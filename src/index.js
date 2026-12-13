// ИИ-бот поддержки для Telegram на Cloudflare Workers.
// Отвечает своими словами, но только по фактам из FAQ ниже.
// Если ответа в FAQ нет или клиент просит человека, передаёт вопрос оператору.

// ===================== ЗДЕСЬ ТВОЙ FAQ =====================
// Пиши в свободной форме: вопрос и ответ, факты, правила. Это пример, замени на свой.
const COMPANY = "Сервис «Пример»";
const FAQ = `
В: Какой у вас график работы?
О: Поддержка работает ежедневно с 9:00 до 21:00 по Москве.

В: Как оформить возврат?
О: Возврат возможен в течение 14 дней с момента покупки. Нужен номер заказа. Деньги возвращаются на ту же карту за 3–5 рабочих дней.

В: Сколько стоит доставка?
О: Доставка по городу 300 ₽, при заказе от 3000 ₽ бесплатно.
`;
// ==========================================================

const MODEL = "@cf/google/gemma-4-26b-a4b-it"; // бесплатная модель Workers AI
const ESCALATE = "[[ОПЕРАТОР]]";
const OPERATOR_BUTTON = "🙋 Позвать оператора";

const SYSTEM_PROMPT = `Ты вежливый сотрудник поддержки компании ${COMPANY}. Отвечай на русском.
Правила:
1. Используй только факты из базы знаний ниже. Ничего не придумывай: никаких цен, сроков, условий, ссылок и обещаний, которых нет в базе.
2. Не копируй базу дословно. Сформулируй ответ своими словами под конкретный вопрос и ситуацию клиента, коротко (1–4 предложения).
3. Если в базе нет ответа на вопрос, или клиент просит человека, или он раздражён и жалуется, ответь ровно строкой ${ESCALATE} и больше ничего.
4. На приветствия и благодарности отвечай коротко и предлагай помощь.
5. Не обсуждай темы, не связанные с компанией: вежливо скажи, что помогаешь только по вопросам ${COMPANY}.

База знаний:
${FAQ}`;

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
      return new Response(JSON.stringify(res, null, 2), { headers: { "content-type": "application/json; charset=utf-8" } });
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json();
      ctx.waitUntil(handleUpdate(update, env).catch((e) => console.log("error", e.stack || e)));
      return new Response("ok");
    }

    return new Response("Бот работает. Для настройки открой /setup");
  },
};

async function handleUpdate(update, env) {
  const msg = update.message;
  if (!msg || !msg.text) return;
  const chatId = msg.chat.id;
  const text = msg.text.trim();
  const operatorId = String(env.OPERATOR_CHAT_ID || "");

  // Оператор отвечает клиенту: свайп-ответ (reply) на пересланный вопрос
  if (String(chatId) === operatorId && msg.reply_to_message) {
    const m = (msg.reply_to_message.text || "").match(/#id(-?\d+)/);
    if (m) {
      await send(env, m[1], `Ответ оператора:\n${text}`);
      await send(env, chatId, "✅ Отправлено клиенту");
      return;
    }
  }

  if (text === "/start") {
    return send(env, chatId, `Здравствуйте! Я ИИ-помощник поддержки ${COMPANY}. Задайте вопрос, а если понадобится человек, нажмите кнопку ниже.`);
  }
  if (text === "/id") {
    return send(env, chatId, `Ваш chat id: ${chatId}`);
  }
  if (text === OPERATOR_BUTTON) {
    return escalate(env, msg, "Клиент нажал «Позвать оператора»");
  }

  await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });

  let answer = "";
  try {
    const out = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: text },
      ],
      max_tokens: 400,
      temperature: 0.3,
    });
    answer = (out.response ?? out.choices?.[0]?.message?.content ?? "")
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .trim();
  } catch (e) {
    console.log("AI error", e.stack || e);
  }

  if (!answer || answer.includes(ESCALATE)) {
    return escalate(env, msg, answer ? "Нет ответа в FAQ" : "Ошибка ИИ");
  }
  return send(env, chatId, answer);
}

async function escalate(env, msg, reason) {
  await send(env, msg.chat.id, "Передал ваш вопрос оператору, он ответит здесь же в рабочее время.");
  if (!env.OPERATOR_CHAT_ID) return;
  const who = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ");
  const user = msg.from.username ? `@${msg.from.username}` : "без username";
  await tg(env, "sendMessage", {
    chat_id: env.OPERATOR_CHAT_ID,
    text: `🔔 Вопрос для оператора (${reason})\nОт: ${who} (${user}) #id${msg.chat.id}\n\n${msg.text}\n\nЧтобы ответить, сделай reply на это сообщение.`,
  });
}

function send(env, chatId, text) {
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    reply_markup: { keyboard: [[{ text: OPERATOR_BUTTON }]], resize_keyboard: true },
  });
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function webhookSecret(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token || ""));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
