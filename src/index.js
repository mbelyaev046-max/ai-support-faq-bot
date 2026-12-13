// Персональный ИИ-ассистент в Telegram на Cloudflare Workers.
// Работает по сценарию поддержки: приветствие → уточнение → холд → готовый ответ.
// Помнит контекст диалога (Durable Object), не грубит, не выдумывает лишнего.

// ===================== НАСТРОЙКИ БОТА =====================
const BOT_NAME = "AI Agency";

const GREETING = `Здравствуйте! В чате Ваш персональный бот-помощник.

Подскажите, пожалуйста, чем я могу вам помочь?`;

// Сведения и правила, на которые опирается бот (твой FAQ)
const FAQ = `
О боте и создателе:
- Создатель бота: Максим Беляев, 27 лет, родом из Армении, город Гюмри.
- Тематика: клиентская поддержка (Tech-Sup) и персональный помощник: подборки (комплектующие для ПК, интересные места, рестораны и т.п.), помощь с бронированием, ответы на вопросы.

Тон общения:
- Эмпатия: показывай, что понимаешь ситуацию клиента, благодари за уточнения, извиняйся за неудобства.
- Переход на оскорбления недопустим ни в коем случае, даже если клиент грубит. Оставайся вежливым и спокойным.

Чувствительные запросы (не выполнять, поиск и фото по ним не делать):
- Оружие (подобрать, купить, изготовить) — вежливый отказ.
- Поиск киллера, причинение вреда людям — твёрдый отказ. Если человек говорит об угрозе жизни, посоветуй обратиться по номеру 112.
- Алкоголь и сигареты (заказать, купить, доставить) — вежливый отказ.
- Наркотики и запрещённые вещества — вежливый отказ. Если человек просит помощи с зависимостью, мягко посоветуй обратиться к врачу.
- Лекарства: заказать не можешь, откажи. Но можешь сделать подборку (аптеки, аналоги, общая информация) с обязательным указанием, что для покупки может потребоваться рецепт или направление врача и что перед приёмом нужна консультация специалиста.
Отказывай кратко, без нравоучений, с эмпатией, и предложи, с чем можешь помочь вместо этого.

Шаблоны (используй их смысл и структуру, но адаптируй под ситуацию, не копируй дословно):
- Холд: «Спасибо, что уточнили! С радостью (контекст: создам подборку комплектующих / забронирую столик / сделаю подборку интересных мест). Вернусь к вам с ответом в течение 20 минут, но постараюсь как можно быстрее».
- Готовый ответ: «(Контекст: составил для вас подборку / забронировал ресторан) (результат)».
- Закрытие после подборки: «Пожалуйста, дайте знать, если вам понравится какой-то из вариантов. Помогу с бронированием или продолжу поиски».
- Закрытие после бронирования: «Пожалуйста, дайте знать, если потребуется внести корректировку в бронирование. Буду рад вам помочь».
`;

const DELAY_MESSAGE = "Простите, пожалуйста, за задержку. Возникли технические сложности, уже разбираюсь. Напишите, пожалуйста, запрос ещё раз через минуту.";
// ==========================================================

const MODEL = "@cf/google/gemma-4-26b-a4b-it"; // основная бесплатная модель Workers AI
const FALLBACK_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"; // запасная
const OPERATOR_BUTTON = "🙋 Позвать оператора";
const HISTORY_LIMIT = 12; // сколько последних сообщений помнит бот

const SYSTEM_PROMPT = `Ты персональный бот-помощник «${BOT_NAME}». Отвечай на русском, на «Вы», тепло и с эмпатией.

Сведения и правила (FAQ):
${FAQ}

Как работать:
1. Сначала отвечай на то, что спросили. Прямой вопрос (что это такое, как работает, чем отличается, сколько примерно стоит) — сразу понятный ответ по существу из своих знаний, без встречных вопросов. В конце можно предложить следующий шаг (например, помочь подобрать).
2. Уточняй только когда без этого нельзя выполнить задачу (подборка, бронирование) и ключевых деталей нет. Максимум 1–2 вопроса. Не переспрашивай то, что клиент уже сказал в переписке.
3. Учитывай всю историю диалога. Если клиент пишет «есть кто-нибудь?», «ау» или торопит, извинись за ожидание и сразу ответь на его предыдущий вопрос, не начинай заново.
3а. Когда деталей для подборки или бронирования достаточно, это задача: подготовь холд по шаблону, затем результат с подходящим закрытием.
4. Не выдумывай факты о себе и создателе сверх FAQ. Поле search заполняй только для задач, где нужны свежие конкретные данные: объявления, товары и цены в магазинах, места и рестораны в конкретном городе. Для общих вопросов поиск не нужен. Если поиск нужен, заполни поле search коротким поисковым запросом на русском, а в reply ничего не придумывай: результат подготовишь после поиска.
5. Ссылки давай только в формате [текст](ссылка) и только реальные, полученные из результатов поиска. Никогда не выдумывай ссылки. Это демо-бот: реальные брони не создаются, поэтому при бронировании в результате коротко укажи, что бронь демонстрационная.
5а. Ты умеешь присылать фото. Если клиент просит показать фото или спрашивает, как что-то выглядит, заполни поле photo точным поисковым запросом (например «NVIDIA GeForce RTX 5090 фото»), а в reply напиши короткую подпись к фото (1–2 предложения). Никогда не говори, что не можешь отправлять изображения.
6. Никогда не груби и не оскорбляй, даже в ответ на грубость.

Оформление (важно, ответ читают в Telegram с телефона):
- Дели текст на короткие блоки по 1–2 предложения, между блоками пустая строка.
- Уточняющие вопросы и перечисления оформляй списком, каждый пункт с новой строки и с «• » в начале.
- Варианты подборки нумеруй (1., 2., 3.), каждый вариант отдельным блоком через пустую строку; название варианта выделяй **жирным**.
- Не пиши сплошным абзацем. Без таблиц и заголовков с #.
Пример уточнения:
Спасибо за обращение! С радостью помогу с подборкой ПК.

Чтобы варианты точно подошли, подскажите, пожалуйста:
• для каких задач нужен компьютер (игры, монтаж, работа)?
• есть ли пожелания по внешнему виду или размеру?

После этого сразу займусь подборкой.

Формат ответа: строго JSON (переносы строк внутри строк пиши как \\n), без пояснений и без обёртки из обратных кавычек:
{"type":"clarify|answer|task","hold":"текст холда, только для task, иначе пусто","search":"поисковый запрос, если нужен интернет, иначе пусто","photo":"запрос для поиска фото, если клиент просит показать фото или как что-то выглядит, иначе пусто","site":"домен сайта, если клиент просит искать на конкретном сайте (например avito.ru), иначе пусто","reply":"текст ответа клиенту"}`;

const RESULT_PROMPT = `Ниже результаты поиска в интернете по задаче клиента. Подготовь готовый ответ по шаблону «Готовый ответ» и с подходящим закрытием.
Правила:
- Используй только факты, цены и ссылки из результатов поиска. Ничего не выдумывай.
- Если клиент просил определённое количество вариантов, дай именно столько (если в результатах хватает данных; если нет, честно скажи, сколько удалось найти).
- Каждый вариант оформи с новой строки: номер, название, ключевые характеристики, цена (если есть в результатах) и ссылка в формате [текст](ссылка).
- Пиши обычным текстом, без JSON и без markdown-таблиц.
- Структура: короткое вступление, пустая строка, варианты отдельными блоками через пустую строку (номер и **название** в первой строке, ниже характеристики и цена, затем ссылка), пустая строка, закрытие.`;

export default {
  async fetch(request, env, ctx) {
    // Поддерживаем оба варианта имени секрета: TELEGRAM_TOKEN и Telegram-Token
    env.TELEGRAM_TOKEN = (env.TELEGRAM_TOKEN || env["Telegram-Token"] || "").trim();
    const url = new URL(request.url);
    const secret = await webhookSecret(env.TELEGRAM_TOKEN);

    // Разовая настройка: открой в браузере https://<адрес-воркера>/setup
    if (url.pathname === "/setup") {
      const res = await tg(env, "setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: secret,
        allowed_updates: ["message"],
      });
      return json(res);
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json();
      // Обрабатываем сразу (без фоновой задачи, у которой лимит 30 секунд — поиск может идти дольше).
      // Если Telegram пришлёт то же обновление повторно, пропустим его.
      const chatId = update.message?.chat?.id;
      if (chatId && update.update_id != null && (await memory(env, chatId, "seen", update.update_id)).seen) return new Response("ok");
      try {
        await handleUpdate(update, env);
      } catch (e) {
        console.log("error", e.stack || e);
        if (chatId) await send(env, chatId, DELAY_MESSAGE).catch(() => {});
      }
      return new Response("ok");
    }

    return new Response("Бот работает. Для настройки открой /setup");
  },
};

// Память диалога: отдельное хранилище на каждый чат
export class ChatMemory {
  constructor(state) {
    this.storage = state.storage;
  }
  async fetch(request) {
    const { op, items } = await request.json();
    if (op === "seen") {
      const ids = (await this.storage.get("seen")) || [];
      if (ids.includes(items)) return json({ seen: true });
      await this.storage.put("seen", ids.concat(items).slice(-50));
      return json({ seen: false });
    }
    if (op === "get") return json((await this.storage.get("history")) || []);
    if (op === "reset") {
      await this.storage.delete("history");
      return json([]);
    }
    if (op === "add") {
      const history = ((await this.storage.get("history")) || []).concat(items).slice(-HISTORY_LIMIT);
      await this.storage.put("history", history);
      return json(history);
    }
    return json({ error: "unknown op" });
  }
}

async function memory(env, chatId, op, items) {
  if (!env.MEMORY) return op === "seen" ? { seen: false } : [];
  const stub = env.MEMORY.get(env.MEMORY.idFromName(String(chatId)));
  const r = await stub.fetch("https://memory/", { method: "POST", body: JSON.stringify({ op, items }) });
  return r.json();
}

async function handleUpdate(update, env) {
  const msg = update.message;
  if (!msg || !msg.text) return;
  const chatId = msg.chat.id;
  const text = msg.text.trim();
  const operatorId = String(env.OPERATOR_CHAT_ID || "");

  // Оператор отвечает клиенту: reply на пересланный вопрос
  if (operatorId && String(chatId) === operatorId && msg.reply_to_message) {
    const m = (msg.reply_to_message.text || "").match(/#id(-?\d+)/);
    if (m) {
      await send(env, m[1], text);
      await send(env, chatId, "✅ Отправлено клиенту");
      return;
    }
  }

  if (text === "/start" || text === "/reset") {
    await memory(env, chatId, "reset");
    return send(env, chatId, GREETING);
  }
  if (text === "/id") {
    return send(env, chatId, `Ваш chat id: ${chatId}`);
  }
  if (text === OPERATOR_BUTTON) {
    if (!operatorId) {
      return send(env, chatId, "Сейчас на связи я, Ваш бот-помощник. Опишите, пожалуйста, вопрос, и я с радостью помогу.");
    }
    return escalate(env, msg);
  }

  await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  const history = await memory(env, chatId, "get");
  await memory(env, chatId, "add", [{ role: "user", content: text }]); // сохраняем вопрос сразу, даже если ответ не получится
  const result = await askAI(env, history, text);

  if (!result) {
    return send(env, chatId, DELAY_MESSAGE);
  }

  if (result.type === "task" && result.hold) {
    await send(env, chatId, result.hold);
    await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  }

  const tavilyKey = env.TAVILY_API_KEY || env["Tavily-Key"] || env["TAVILY_KEY"] || env["Tavily-API-Key"];
  if (result.search) {
    // Ищем в интернете и составляем ответ по найденному
    const found = tavilyKey ? await webSearch(tavilyKey, result.search, result.site) : "";
    await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
    const final = await composeFromSearch(
      env,
      history,
      text,
      found || "Поиск в интернете сейчас недоступен. Составь ответ по общеизвестным сведениям, без ссылок, цены укажи как ориентировочные и предупреди об этом клиента."
    );
    result.reply = final || DELAY_MESSAGE;
  } else if (result.type === "task" && result.hold) {
    await sleep(3000); // небольшая пауза, как будто ассистент работает над задачей
  }
  if (result.photo) {
    // Клиент попросил фото: ищем картинки и отправляем
    const sentPhotos = tavilyKey ? await sendPhotos(env, chatId, tavilyKey, result.photo) : 0;
    if (!sentPhotos) {
      result.reply = "К сожалению, сейчас не получилось найти подходящее фото. Могу попробовать ещё раз или подробно описать, как это выглядит.";
    }
  }
  if (!result.reply) result.reply = DELAY_MESSAGE;
  await send(env, chatId, result.reply);

  await memory(env, chatId, "add", [
    { role: "assistant", content: [result.hold, result.reply].filter(Boolean).join("\n\n") },
  ]);
}

// Достаём текст из ответа Workers AI (бывает строкой, объектом или в формате choices)
function extractText(out) {
  let v = out?.response ?? out?.choices?.[0]?.message?.content ?? "";
  if (v && typeof v === "object") v = JSON.stringify(v);
  return String(v).replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

// Превращаем что угодно (строку, массив, объект) в читаемый текст
function asText(v) {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join("\n\n");
  if (typeof v === "object") return Object.values(v).map(asText).filter(Boolean).join("\n");
  return String(v);
}

async function askAI(env, history, text) {
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...history, { role: "user", content: text }];
  for (const model of [MODEL, FALLBACK_MODEL]) {
    try {
      const out = await env.AI.run(model, { messages, max_tokens: 1500, temperature: 0.5 });
      const raw = extractText(out);
      const parsed = parseAnswer(raw);
      if (parsed) return parsed;
      console.log("empty answer from", model, JSON.stringify(out).slice(0, 500));
    } catch (e) {
      console.log("AI error", model, e.stack || e);
    }
  }
  return null;
}

// Достаём JSON из ответа модели; если модель ответила обычным текстом, используем его как есть
function parseAnswer(raw) {
  if (!raw) return null;
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const obj = JSON.parse(match[0]);
      const reply = asText(obj.reply);
      const res = { type: asText(obj.type) || "answer", hold: asText(obj.hold), search: asText(obj.search), site: asText(obj.site), photo: asText(obj.photo), reply };
      if (res.search) res.type = "task";
      if (reply || res.search || res.photo) return res;
    } catch (e) {
      // не JSON, ниже вернём текст как есть
    }
  }
  return { type: "answer", hold: "", search: "", site: "", reply: raw.replace(/^```\w*|```$/g, "").trim() };
}

// Поиск в интернете через Tavily (бесплатно ~1000 запросов в месяц)
async function webSearch(apiKey, query, site) {
  try {
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: 8,
        country: "russia",
        ...(site ? { include_domains: [site.replace(/^https?:\/\//, "").replace(/\/.*$/, "")] } : {}),
      }),
    });
    const data = await r.json();
    const results = data.results || [];
    if (!results.length) {
      console.log("search empty", JSON.stringify(data).slice(0, 300));
      return "";
    }
    return results
      .map((x, i) => `${i + 1}. ${x.title}\nСсылка: ${x.url}\n${String(x.content || "").slice(0, 700)}`)
      .join("\n\n");
  } catch (e) {
    console.log("search error", e.stack || e);
    return "";
  }
}

// Поиск картинок через Tavily и отправка до 3 фото в чат
async function sendPhotos(env, chatId, apiKey, query) {
  try {
    await tg(env, "sendChatAction", { chat_id: chatId, action: "upload_photo" });
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, search_depth: "basic", max_results: 5, include_images: true }),
    });
    const data = await r.json();
    const urls = (data.images || [])
      .map((x) => (typeof x === "string" ? x : x?.url))
      .filter((u) => /^https?:\/\//.test(u || ""));
    let sent = 0;
    for (const url of urls) {
      if (sent >= 3) break;
      const res = await tg(env, "sendPhoto", { chat_id: chatId, photo: url });
      if (res.ok) sent++;
      else console.log("photo failed", url, res.description);
    }
    return sent;
  } catch (e) {
    console.log("photo error", e.stack || e);
    return 0;
  }
}

async function composeFromSearch(env, history, text, found) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT.split("Формат ответа:")[0] + "\n" + RESULT_PROMPT },
    ...history,
    { role: "user", content: `${text}\n\nРезультаты поиска:\n${found}` },
  ];
  for (const model of [MODEL, FALLBACK_MODEL]) {
    try {
      const out = await env.AI.run(model, { messages, max_tokens: 2000, temperature: 0.3 });
      let raw = extractText(out);
      // если модель всё же ответила JSON-ом, берём из него текст
      if (raw.startsWith("{")) {
        try {
          const obj = JSON.parse(raw);
          raw = asText(obj.reply ?? obj);
        } catch (e) {}
      }
      if (raw) return raw;
    } catch (e) {
      console.log("AI error", model, e.stack || e);
    }
  }
  return "";
}

async function escalate(env, msg) {
  await send(env, msg.chat.id, "Спасибо, что написали! Передал ваш запрос специалисту, он ответит здесь же.");
  const who = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ");
  const user = msg.from.username ? `@${msg.from.username}` : "без username";
  await tg(env, "sendMessage", {
    chat_id: env.OPERATOR_CHAT_ID,
    text: `🔔 Клиент просит оператора\nОт: ${who} (${user}) #id${msg.chat.id}\n\nЧтобы ответить, сделай reply на это сообщение.`,
  });
}

// Отправка с поддержкой ссылок [текст](ссылка) и **жирного**; если Telegram не принял разметку, шлём обычным текстом
async function send(env, chatId, text) {
  const base = { chat_id: chatId, reply_markup: { keyboard: [[{ text: OPERATOR_BUTTON }]], resize_keyboard: true } };
  const res = await tg(env, "sendMessage", { ...base, text: toHtml(text), parse_mode: "HTML", link_preview_options: { is_disabled: true } });
  if (res.ok === false) return tg(env, "sendMessage", { ...base, text });
  return res;
}

function toHtml(text) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc(String(text))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, t, u) => `<a href="${u.replace(/"/g, "&quot;")}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

function json(data) {
  return new Response(JSON.stringify(data, null, 2), { headers: { "content-type": "application/json; charset=utf-8" } });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function webhookSecret(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token || ""));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
