// Персональный ИИ-ассистент в Telegram на Cloudflare Workers.
// Работает по сценарию поддержки: приветствие → уточнение → холд → готовый ответ.
// Помнит контекст диалога (Durable Object), не грубит, не выдумывает лишнего.
// По адресу /game раздаёт веб-игру «Симулятор оператора LQX-Concierge» (открывается кнопкой меню в боте).

import GAME_HTML from "./game.html";
import { handleGameApi } from "./game-api.js";

// ===================== НАСТРОЙКИ БОТА =====================
const BOT_NAME = "LQX-Concierge";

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

// Пасхалка: очень редкий «отказ уставшего оператора» (0.005 = 1 раз на 200 сообщений; 0 — выключить)
const RARE_REFUSAL_CHANCE = 0.005;
const RARE_REFUSAL = `Очень вас понимаю, как клиент клиента и очень хотел бы вам помочь, но, к сожалению, я работаю за зарплату ниже МРОТа, а требования, будто я миллионы получаю.

Завидую вам, вы наверное работаете в известной компании, где вас не обделяют в заработной плате, а у меня семья, трое детей, скоро Мишу к школе готовить, учебники покупать, так ещё и в добавок долги по ипотеке и кредиту, еле свожу концы с концами.

Извините, пожалуйста, что всё это вывалил на вас. Мне даже как-то спокойнее на душе стало, будто огромный камень с моих плеч упал. А знаете что?! Вот я с вами пообщался и у меня появилась мотивация расти дальше, давно хотел уволиться, но разные мысли меня останавливали. Прямо сейчас подпишу заявление об увольнении, устал я уже заниматься всем этим.

Спасибо вам большое, и извините, чат я закрываю, напишите следом что-нибудь, вам ответит другой оператор и продолжит решение вашей ситуации.
Желаю вам хорошего дня и отличнейшего настроения`;
const NEW_OPERATOR_INTRO = "Здравствуйте! Меня зовут Алексей, я подключился вместо коллеги и продолжу работу по вашему запросу.";

const DELAY_HOLD_MESSAGE = "Простите, пожалуйста, за задержку. Уже заканчиваю работу по вашему запросу, вернусь к вам с результатом в течение 5 минут.";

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
- Каждый вариант — это конкретный товар, место или объявление из результатов, а не обобщённая «сборка» или «вариант конфигурации».
- Цену указывай точную, как в результатах (например «189 990 ₽»). Никаких диапазонов «от и до». Если цены в результатах нет, напиши «цена по ссылке».
- Ссылка обязательна у каждого варианта, строго в формате [название варианта](ссылка из результатов), например [Игровой ПК RTX 4070 Super](https://...).
- Варианты, которые не подходят под требования клиента (бюджет, город, характеристики), не включай.
- Если клиент просил определённое количество вариантов, дай именно столько (если в результатах хватает данных; если нет, честно скажи, сколько удалось найти).
- Каждый вариант оформи с новой строки: номер, название, ключевые характеристики, цена (если есть в результатах) и ссылка в формате [текст](ссылка).
- Пиши обычным текстом, без JSON и без markdown-таблиц.
- Структура: короткое вступление, пустая строка, варианты отдельными блоками через пустую строку (номер и **название** в первой строке, ниже характеристики и цена, затем ссылка), пустая строка, закрытие.`;

// Находим секреты, как бы их ни назвали (TELEGRAM_TOKEN, Telegram-Token, TAVILY_API_KEY, Tavily-Key и т.п.)
function normalizeEnv(env) {
  const find = (re) => {
    const key = Object.keys(env).find((k) => re.test(k) && typeof env[k] === "string" && env[k].trim());
    return key ? env[key].trim() : "";
  };
  env.TELEGRAM_TOKEN = (env.TELEGRAM_TOKEN || find(/telegram|bot[-_]?token/i) || "").trim();
  env.TAVILY_KEY = find(/tavily/i);
  env.ELEVENLABS_KEY = find(/eleven/i);
  env.OPERATOR_CHAT_ID = String(env.OPERATOR_CHAT_ID || find(/operator/i) || "").trim();
  return env;
}

export default {
  async fetch(request, env, ctx) {
    normalizeEnv(env);
    const url = new URL(request.url);
    const secret = await webhookSecret(env.TELEGRAM_TOKEN);

    // Разовая настройка: открой в браузере https://<адрес-воркера>/setup
    if (url.pathname === "/setup") {
      const webhook = await tg(env, "setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: secret,
        allowed_updates: ["message"],
      });
      const menu = await tg(env, "setChatMenuButton", {
        menu_button: { type: "web_app", text: "🎮 Игра", web_app: { url: `${url.origin}/game` } },
      });
      const commands = await tg(env, "setMyCommands", {
        commands: [
          { command: "start", description: "Начать диалог заново" },
          { command: "game", description: "Симулятор оператора LQX-Concierge" },
        ],
      });
      return json({ ok: webhook.ok && menu.ok, webhook, menu, commands });
    }

    // Веб-игра (Telegram Mini App)
    if (url.pathname === "/game" || url.pathname === "/game/") {
      return new Response(GAME_HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url.pathname.startsWith("/api/")) {
      return handleGameApi(request, env, url, { runModels, extractText });
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json();
      const chatId = update.message?.chat?.id;
      if (!chatId) return new Response("ok");
      if (!env.MEMORY) {
        // запасной вариант без хранилища: обрабатываем сразу
        await handleUpdate(update, env, noMemory()).catch((e) => console.log("error", e.stack || e));
        return new Response("ok");
      }
      // Кладём сообщение в очередь чата и сразу отвечаем Telegram.
      // Обработка идёт в фоне через будильник Durable Object (до 15 минут, поиск не обрывается).
      const stub = env.MEMORY.get(env.MEMORY.idFromName(String(chatId)));
      await stub.fetch("https://memory/enqueue", { method: "POST", body: JSON.stringify(update) });
      return new Response("ok");
    }

    return new Response("Бот работает. Для настройки открой /setup, игра: /game");
  },
};

// Память диалога и очередь сообщений: отдельное хранилище на каждый чат
export class ChatMemory {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env;
  }

  async fetch(request) {
    const update = await request.json();
    const seen = (await this.storage.get("seen")) || [];
    if (update.update_id != null && seen.includes(update.update_id)) return new Response("dup");
    await this.storage.put("seen", seen.concat(update.update_id).slice(-50));
    const queue = (await this.storage.get("queue")) || [];
    queue.push(update);
    await this.storage.put("queue", queue);
    if (!(await this.storage.getAlarm())) await this.storage.setAlarm(Date.now());
    return new Response("queued");
  }

  async alarm() {
    const env = normalizeEnv(this.env);
    const mem = {
      get: async () => (await this.storage.get("history")) || [],
      add: async (items) => {
        const history = ((await this.storage.get("history")) || []).concat(items).slice(-HISTORY_LIMIT);
        await this.storage.put("history", history);
      },
      reset: async () => this.storage.delete(["history", "flags"]),
      getFlag: async (name) => ((await this.storage.get("flags")) || {})[name],
      setFlag: async (name, value) => {
        const flags = (await this.storage.get("flags")) || {};
        flags[name] = value;
        await this.storage.put("flags", flags);
      },
    };
    for (let i = 0; i < 20; i++) {
      const queue = (await this.storage.get("queue")) || [];
      if (!queue.length) break;
      const update = queue.shift();
      await this.storage.put("queue", queue);
      try {
        await handleUpdate(update, env, mem);
      } catch (e) {
        console.log("error", e.stack || e);
        const chatId = update.message?.chat?.id;
        if (chatId) await send(env, chatId, DELAY_MESSAGE).catch(() => {});
      }
    }
  }
}

function noMemory() {
  return { get: async () => [], add: async () => {}, reset: async () => {}, getFlag: async () => undefined, setFlag: async () => {} };
}

async function handleUpdate(update, env, mem) {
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
    await mem.reset();
    return send(env, chatId, GREETING);
  }
  if (text === "/game") {
    return tg(env, "sendMessage", {
      chat_id: chatId,
      text: "🎮 Симулятор оператора LQX-Concierge: стажировочный день. Нажмите кнопку «🎮 Игра» в меню рядом с полем ввода.",
    });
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
  const stored = await mem.get();
  const history = stored.map((m) => ({ role: m.role, content: m.content }));
  const lastAssistant = [...stored].reverse().find((m) => m.role === "assistant");
  await mem.add([{ role: "user", content: text }]); // сохраняем вопрос сразу, даже если ответ не получится

  // Пасхалка «уставший оператор»
  if (await mem.getFlag("newOperator")) {
    await mem.setFlag("newOperator", false);
    await send(env, chatId, NEW_OPERATOR_INTRO);
  } else if (Math.random() < RARE_REFUSAL_CHANCE && stored.length >= 2) {
    await mem.setFlag("newOperator", true);
    await mem.add([{ role: "assistant", content: RARE_REFUSAL }]);
    return send(env, chatId, RARE_REFUSAL);
  }

  const result = await askAI(env, history, text);
  if (!result) {
    return send(env, chatId, DELAY_MESSAGE);
  }

  if (result.search || result.hold) result.type = "task";
  if (result.type === "task" && result.hold) {
    // Если прошлый холд ещё не закрыт результатом, не даём новый, а извиняемся за задержку
    const hold = lastAssistant?.pending ? DELAY_HOLD_MESSAGE : result.hold;
    await send(env, chatId, hold);
    await mem.add([{ role: "assistant", content: hold, pending: true }]);
    await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  }

  if (result.search) {
    // Ищем в интернете и составляем ответ по найденному
    const found = env.TAVILY_KEY ? await webSearch(env.TAVILY_KEY, result.search, result.site) : null;
    await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
    if (!env.TAVILY_KEY) {
      result.reply = "Простите, пожалуйста, поиск в интернете сейчас недоступен, поэтому не могу дать актуальные варианты с ценами и ссылками. Попробуйте, пожалуйста, чуть позже.";
    } else if (!found.text) {
      result.reply = "Простите, пожалуйста, по вашему запросу не удалось найти актуальных предложений. Могу поискать на других площадках или с немного другими параметрами, подскажите, как вам удобнее?";
    } else {
      const final = await composeFromSearch(env, history, text, found.note ? `${found.note}\n\n${found.text}` : found.text);
      result.reply = final || DELAY_MESSAGE;
    }
  } else if (result.type === "task" && result.hold) {
    await sleep(3000); // небольшая пауза, как будто ассистент работает над задачей
  }
  if (result.photo) {
    // Клиент попросил фото: ищем картинки и отправляем
    const sentPhotos = env.TAVILY_KEY ? await sendPhotos(env, chatId, env.TAVILY_KEY, result.photo) : 0;
    if (!sentPhotos) {
      result.reply = "К сожалению, сейчас не получилось найти подходящее фото. Могу попробовать ещё раз или подробно описать, как это выглядит.";
    }
  }
  if (!result.reply) result.reply = DELAY_MESSAGE;
  await send(env, chatId, result.reply);
  await mem.add([{ role: "assistant", content: result.reply }]);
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

// Запрос к нейросети: основная модель, при сбое запасная
async function runModels(env, messages, options = {}) {
  const { fast, ...opts } = options;
  options = opts;
  // для игры важна скорость: сначала быстрая модель
  for (const model of fast ? [FALLBACK_MODEL, MODEL] : [MODEL, FALLBACK_MODEL]) {
    try {
      const out = await env.AI.run(model, { messages, max_tokens: 1500, temperature: 0.5, ...options });
      const raw = extractText(out);
      if (raw) return raw;
      console.log("empty answer from", model, JSON.stringify(out).slice(0, 500));
    } catch (e) {
      console.log("AI error", model, e.stack || e);
    }
  }
  return "";
}

async function askAI(env, history, text) {
  const raw = await runModels(env, [{ role: "system", content: SYSTEM_PROMPT }, ...history, { role: "user", content: text }]);
  return parseAnswer(raw);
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

// Поиск в интернете через Tavily (бесплатно ~1000 запросов в месяц).
// Если на нужном сайте (например, Авито) нашлось мало результатов, добираем из других источников.
async function webSearch(apiKey, query, site) {
  const domain = site ? site.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") : "";
  let results = await tavily(apiKey, query, domain);
  let note = "";
  if (domain && results.length < 3) {
    const extra = await tavily(apiKey, query, "");
    if (extra.length) {
      note = `На сайте ${domain} нашлось мало подходящих результатов (${results.length}). Остальные варианты взяты с других сайтов — обязательно скажи об этом клиенту.`;
      const seenUrls = new Set(results.map((x) => x.url));
      results = results.concat(extra.filter((x) => !seenUrls.has(x.url)));
    }
  }
  const text = results
    .slice(0, 10)
    .map((x, i) => `${i + 1}. ${x.title}\nСсылка: ${x.url}\n${String(x.content || "").slice(0, 700)}`)
    .join("\n\n");
  return { text, note };
}

async function tavily(apiKey, query, domain) {
  try {
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: 8,
        country: "russia",
        ...(domain ? { include_domains: [domain] } : {}),
      }),
    });
    const data = await r.json();
    if (!data.results?.length) console.log("search empty", query, domain, JSON.stringify(data).slice(0, 300));
    return data.results || [];
  } catch (e) {
    console.log("search error", e.stack || e);
    return [];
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
  let raw = await runModels(env, messages, { max_tokens: 2000, temperature: 0.3 });
  // если модель всё же ответила JSON-ом, берём из него текст
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw);
      raw = asText(obj.reply ?? obj);
    } catch (e) {}
  }
  return raw;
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
    .replace(/\[([^\]]+)\]\s*\(\s*<?(https?:\/\/[^\s)>]+)>?\s*\)/g, (m, t, u) => `<a href="${u.replace(/"/g, "&quot;")}">${t}</a>`)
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
