const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edzryurrokvreosddqbz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_KEY;
const BOT_TOKEN = process.env.TG_BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || process.env.TG_CHAT_ID;

function getKyivDateStr(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
}

async function sendTelegramMessage(chatId, text) {
  if (!chatId) return { ok: false, skipped: true };
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text
    })
  });
  const data = await res.json();
  if (!data.ok) {
    console.error(`Telegram error for chat ${chatId}:`, data);
  }
  return data;
}

async function main() {
  if (!SUPABASE_URL || !SUPABASE_KEY || !BOT_TOKEN) {
    throw new Error('Missing SUPABASE_URL, SUPABASE_KEY/SUPABASE_SERVICE_KEY, or TG_BOT_TOKEN');
  }

  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json'
  };

  const todayStr = getKyivDateStr(0);
  const tomorrowStr = getKyivDateStr(1);

  const [rentalsRes, clientsRes, scootersRes] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/rentals?status=eq.active&select=*`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/clients?select=*`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/scooters?select=*`, { headers })
  ]);

  if (!rentalsRes.ok) {
    throw new Error(`Supabase rentals error: ${rentalsRes.status} ${await rentalsRes.text()}`);
  }
  if (!clientsRes.ok) {
    throw new Error(`Supabase clients error: ${clientsRes.status} ${await clientsRes.text()}`);
  }
  if (!scootersRes.ok) {
    throw new Error(`Supabase scooters error: ${scootersRes.status} ${await scootersRes.text()}`);
  }

  const rentals = await rentalsRes.json();
  const clients = await clientsRes.json();
  const scooters = await scootersRes.json();

  const targets = rentals.filter((r) => r.next_payment_date && r.next_payment_date <= tomorrowStr);

  console.log(`Kyiv date: ${todayStr}. Active rentals: ${rentals.length}, matching (<= ${tomorrowStr}): ${targets.length}`);

  const adminLines = [];

  for (const r of targets) {
    const client = clients.find((c) => c.id === r.client_id);
    const scooter = scooters.find((s) => s.id === r.scooter_id);
    const scooterLabel = scooter ? `${scooter.code} (${scooter.model})` : 'скутер';
    const amount = Number(r.amount || 0);

    let statusText = 'завтра дата оплати';
    if (r.next_payment_date === todayStr) statusText = 'сьогодні дата оплати';
    else if (r.next_payment_date < todayStr) statusText = 'оплата прострочена';

    const clientMsg =
      `Нагадування щодо оренди (${scooterLabel}):\n` +
      `Статус: ${statusText}\n` +
      `Дата оплати: ${r.next_payment_date}\n` +
      `Сума до сплати: ${amount} грн`;

    if (client && client.tg_chat_id) {
      await sendTelegramMessage(client.tg_chat_id, clientMsg);
    }

    adminLines.push(
      `• ${client ? client.name : 'Клієнт'} — ${scooterLabel} | ${r.next_payment_date} | ${amount} грн (${statusText})`
    );
  }

  if (ADMIN_CHAT_ID && adminLines.length > 0) {
    await sendTelegramMessage(
      ADMIN_CHAT_ID,
      `Звіт по оплатах (${todayStr}):\n` + adminLines.join('\n')
    );
  }

  console.log('Notify script finished successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
