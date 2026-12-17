// API для веб-игры «Симулятор оператора LQX-Concierge»:
//   POST /api/client — реплика клиента (ИИ играет требовательного и грубого клиента)
//   POST /api/staff  — реплика сотрудника ресторана во время звонка
//   POST /api/tts    — озвучка реплики голосом ElevenLabs (случайный голос на звонок)

const MAX_TEXT = 600;
const MAX_HISTORY = 16;

export async function handleGameApi(request, env, url, ai) {
  if (request.method !== "POST") return jsonResponse({ error: "method" }, 405);
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: "bad json" }, 400);
  }
  try {
    if (url.pathname === "/api/client") return jsonResponse({ text: await clientReply(env, body, ai) });
    if (url.pathname === "/api/staff") return jsonResponse({ text: await staffReply(env, body, ai) });
    if (url.pathname === "/api/tts") return tts(env, body);
  } catch (e) {
    console.log("game api error", e.stack || e);
    return jsonResponse({ error: "server" }, 500);
  }
  return jsonResponse({ error: "not found" }, 404);
}

function clean(v, max = MAX_TEXT) {
  return String(v ?? "").slice(0, max);
}

function cleanHistory(history, roles) {
  return (Array.isArray(history) ? history : [])
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: roles[m.from] || "user", content: clean(m.text) }))
    .filter((m) => m.content);
}

// ---------- Клиент ----------
const TEMPERS = {
  aggressive: "агрессивный хам. Постоянно на взводе, материшься, называешь оператора еблан, чмо, дебил, на любой косяк или бред орёшь матом и бросаешься громкими пустыми угрозами в духе «я тебе щас ебало снесу», «я тебя уволю нахер». Пишешь резко, иногда капсом.",
  troll: "тролль-рофлер. Над косяками и бредом оператора угораешь: «ахахах, ты серьёзно?», «братан, ты угараешь», подкалываешь, материшься для красного словца, но без злобы. Ошибки всё равно замечаешь и требуешь исправить, просто с издёвкой.",
  calm: "сдержанный и сговорчивый, но требовательный. Говоришь сухо и вежливо, без мата. На ошибки спокойно указываешь и просишь исправить, на нормальные предложения соглашаешься: «Хорошо, давайте так», «Устраивает».",
};
async function clientReply(env, body, ai) {
  const brief = clean(body.brief, 1500);
  const event = clean(body.event, 800);
  const persona = clean(body.persona, 200) || "Виктор Андреевич, владелец сети автосалонов";
  const temper = TEMPERS[body.temper] || TEMPERS.aggressive;
  const system = `Ты играешь роль клиента премиального консьерж-сервиса LQX-Concierge в обучающей игре для операторов поддержки (18+, вымышленная ситуация).
Ты: ${persona}. Ты платишь большие деньги и считаешь, что сервис создан, чтобы тебе угождать.
Твой характер: ${temper}
Твой запрос к оператору (ты его знаешь и не меняешь):
${brief}
Правила:
- Отвечай коротко, 1–3 предложения, как живой человек в мессенджере, без кавычек и без подписи.
- Никогда не используй слова «ТЗ», «техническое задание», «запрос клиента». Ты обычный человек: если надо напомнить, что ты хотел, называй конкретику своими словами (город, дату, время, сколько человек, бюджет).
- Не повторяй одну и ту же фразу дважды, каждая реплика новая и живая.
- Если оператор уточняет детали, ответь по существу.
- Если оператор ошибся (не тот город, дата, время, район, бюджет и т.п.), отреагируй в своём характере и назови ошибку.
- Если оператор пишет бред, не по делу или хамит — реагируй в своём характере.
- Если всё сделано хорошо, отреагируй в своём характере, без восторгов.
- Не выходи из роли и не пиши, что ты ИИ. Без оскорблений по национальности, религии и полу.`;
  const messages = [
    { role: "system", content: system },
    ...cleanHistory(body.history, { client: "assistant", operator: "user" }),
  ];
  if (event) messages.push({ role: "user", content: `[Ситуация в игре, оператор этого не видит: ${event}. Напиши свою следующую реплику клиенту.]` });
  if (messages[messages.length - 1].role !== "user") messages.push({ role: "user", content: "[Напиши свою следующую реплику.]" });
  const text = await ai.runModels(env, messages, { max_tokens: 200, temperature: 0.9, fast: true });
  return stripQuotes(text);
}

// ---------- Сотрудник ресторана ----------
async function staffReply(env, body, ai) {
  const v = body.venue || {};
  const f = body.facts || {};
  const facts = `Заведение: ${clean(v.type, 30)} «${clean(v.name, 80)}», город ${clean(v.city, 40)}, район ${clean(v.district, 40)}.
Тебя зовут ${clean(body.staffName, 30)}.
Свободные столы на запрошенные дату и время: ${f.available ? "ДА, есть" : "НЕТ, полная посадка (предложи только лист ожидания)"}.
Депозит: ${f.deposit ? `да, ${f.depositAmount} ₽ на человека` : "нет, депозит не нужен"}.
${f.deposit ? `В депозит входит: ${clean(f.depositIncludes, 120)}.
Способы оплаты депозита: ${clean(f.payment, 80)}.
${f.paymentDeadline ? `Срок оплаты: ${clean(f.paymentDeadline, 80)}.` : ""}
${f.refund ? `Возврат 100% депозита: ${clean(f.refund, 120)}.` : ""}` : ""}
Бронь при опоздании держим: ${clean(f.lateHold, 40)}.
Ограничение стола по времени: ${clean(f.timeLimit, 40)}.
Дресс-код: ${clean(f.dressCode, 120)}.
Привилегии для гостей LQX-Concierge: ${clean(f.privileges, 120)}.
Подтверждение брони гостю: обычно звоним; если просят — можем отправить СМС вместо звонка.`;
  const system = `Ты администратор ресторана и отвечаешь на телефонный звонок оператора консьерж-сервиса в обучающей игре.
${facts}
Правила:
- Говори как по телефону: вежливо, коротко, 1–2 предложения, без списков и эмодзи.
- Сообщай только то, о чём спросили. Не выдавай все факты сразу.
- Если спрашивают о чём-то, чего нет в фактах, ответь правдоподобно и коротко, не противореча фактам.
- Если просят забронировать и столы есть — запиши бронь, повтори дату, время и количество гостей, которые назвал оператор.
- Если столов нет — вежливо откажи.
- Не выходи из роли, не пиши, что ты ИИ.`;
  const messages = [
    { role: "system", content: system },
    ...cleanHistory(body.history, { staff: "assistant", operator: "user" }),
  ];
  if (messages[messages.length - 1].role !== "user") messages.push({ role: "user", content: "Алло?" });
  const text = await ai.runModels(env, messages, { max_tokens: 160, temperature: 0.6, fast: true });
  return stripQuotes(text);
}

function stripQuotes(t) {
  return String(t || "")
    .replace(/^["«„]+|["»“]+$/g, "")
    .replace(/^(Клиент|Администратор|Сотрудник)\s*:\s*/i, "")
    .trim();
}

// ---------- Озвучка ElevenLabs ----------
let voicesCache = null;

async function tts(env, body) {
  if (!env.ELEVENLABS_KEY) return jsonResponse({ error: "no key" }, 501);
  if (!(await validInitData(body.initData, env.TELEGRAM_TOKEN))) return jsonResponse({ error: "auth" }, 401);
  const text = clean(body.text, 400);
  if (!text) return jsonResponse({ error: "empty" }, 400);
  let voiceId = /^[A-Za-z0-9]{10,40}$/.test(body.voiceId || "") ? body.voiceId : "";
  if (!voiceId) {
    const voices = await listVoices(env.ELEVENLABS_KEY);
    if (!voices.length) return jsonResponse({ error: "no voices" }, 502);
    voiceId = voices[Math.floor(Math.random() * voices.length)];
  }
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_64`, {
    method: "POST",
    headers: { "xi-api-key": env.ELEVENLABS_KEY, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
  });
  if (!r.ok) {
    console.log("tts error", r.status, (await r.text()).slice(0, 300));
    return jsonResponse({ error: "tts" }, 502);
  }
  return new Response(r.body, { headers: { "content-type": "audio/mpeg", "x-voice-id": voiceId } });
}

async function listVoices(key) {
  if (voicesCache) return voicesCache;
  for (const path of ["/v2/voices?page_size=100", "/v1/voices"]) {
    try {
      const r = await fetch(`https://api.elevenlabs.io${path}`, { headers: { "xi-api-key": key } });
      if (!r.ok) continue;
      const data = await r.json();
      const ids = (data.voices || []).map((v) => v.voice_id).filter(Boolean);
      if (ids.length) return (voicesCache = ids);
    } catch (e) {
      console.log("voices error", e.stack || e);
    }
  }
  return [];
}

// Проверка, что запрос пришёл из Telegram Mini App нашего бота (чтобы чужие не тратили кредиты ElevenLabs)
async function validInitData(initData, botToken) {
  if (!initData || !botToken) return false;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return false;
  params.delete("hash");
  const dataCheck = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const enc = new TextEncoder();
  const hmac = async (keyBytes, msg) => {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
  };
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  const sig = await hmac(secret, dataCheck);
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === hash;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
