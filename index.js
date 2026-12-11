const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const qrcode = require("qrcode-terminal");

function formatoCorto(num) {
  const n = Number(num) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

async function obtenerDatosTikTok(url) {
  const endpoint = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = await res.json();
  if (json.code !== 0 || !json.data) {
    throw new Error(json.msg || "No se pudo obtener el video");
  }

  const d = json.data;
  return {
    videoUrl: d.hdplay || d.play,
    autor: d.author?.unique_id || "desconocido",
    likes: d.digg_count ?? 0,
    comentarios: d.comment_count ?? 0,
    compartidos: d.share_count ?? 0,
    titulo: d.title || ""
  };
}

function extraerTexto(msg) {
  return (
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    ""
  ).trim();
}

async function iniciarBot() {
  const { state, saveCreds } = await useMultiFileAuthState("./sesion_tt");

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: "silent" })
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log("Escanea este QR en WhatsApp > Dispositivos vinculados:");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "open") {
      console.log("Bot conectado. Usa !tt <link de TikTok>");
    }

    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const reconectar = code !== DisconnectReason.loggedOut;
      console.log("Desconectado. Reconectar:", reconectar);
      if (reconectar) iniciarBot();
    }
  });

  sock.ev.on("messages.upsert", async ({ messages }) => {
    const msg = messages[0];
    if (!msg || !msg.message || msg.key.fromMe) return;

    const texto = extraerTexto(msg);
    if (!/^!tt\b/i.test(texto)) return;

    const chatId = msg.key.remoteJid;
    const url = texto.split(/\s+/)[1];

    if (!url || !/tiktok\.com/i.test(url)) {
      await sock.sendMessage(
        chatId,
        { text: "Escribe: *!tt <enlace de TikTok>*" },
        { quoted: msg }
      );
      return;
    }

    await sock.sendMessage(chatId, {
      react: { text: "⏳", key: msg.key }
    });

    try {
      const data = await obtenerDatosTikTok(url);
      if (!data.videoUrl) throw new Error("Sin enlace de descarga");

      const caption = [
        "🎬 *TikTok sin marca de agua*",
        `👤 *Creador:* @${data.autor}`,
        `❤️ *Likes:* ${formatoCorto(data.likes)} | 💬 *Comentarios:* ${formatoCorto(data.comentarios)} | 🔁 *Compartidos:* ${formatoCorto(data.compartidos)}`,
        data.titulo ? `📝 ${data.titulo.slice(0, 140)}` : ""
      ]
        .filter(Boolean)
        .join("\n");

      await sock.sendMessage(
        chatId,
        {
          video: { url: data.videoUrl },
          caption
        },
        { quoted: msg }
      );

      await sock.sendMessage(chatId, {
        react: { text: "✅", key: msg.key }
      });
    } catch (err) {
      await sock.sendMessage(chatId, {
        react: { text: "❌", key: msg.key }
      });
      await sock.sendMessage(
        chatId,
        { text: "No pude descargar el video. Verifica que el enlace sea público." },
        { quoted: msg }
      );
    }
  });
}

iniciarBot();
