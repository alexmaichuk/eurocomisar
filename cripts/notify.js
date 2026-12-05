const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edzryurrokvreosddqbz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const BOT_TOKEN = process.env.TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
const DEFAULT_CHAT_ID = process.env.TG_CHAT_ID;

async function sendTg(chatId, text) {
  if (!chatId) return;
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  });
  const data = await res.json();
  if (!data.ok) {
    console.error('Telegram API error:', data);
  }
}

async function main() {
  if (!SUPABASE_KEY || !BOT_TOKEN) {
    throw new Error('Missing SUPABASE_SERVICE_KEY or TG_BOT_TOKEN');
  }

  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json'
  };

  const todayStr = new Date().toISOString().slice(0, 10);

  const [rentalsRes, clientsRes, scootersRes] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/rentals?status=eq.active&select=*`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/clients?select=*`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/scooters?select=*`, { headers })
  ]);

  if (!rentalsRes.ok || !clientsRes.ok || !scootersRes.ok) {
    throw new Error('Supabase request failed');
  }

  const rentals = await rentalsRes.json();
  const clients = await clientsRes.json();
  const scooters = await scootersRes.json();

  const dueRentals = rentals.filter((r) => r.next_payment_date && r.next_payment_date <= todayStr);

  for (const r of dueRentals) {
    const client = clients.find((c) => c.id === r.client_id);
    const scooter = scooters.find((s) => s.id === r.scooter_id);
    const targetChat = client?.tg_chat_id || DEFAULT_CHAT_ID;
    const msg =
      `Нагадування по оренді (${scooter ? scooter.code : 'скутер'}):\n` +
      `Клієнт: ${client ? client.name : '—'}\n` +
      `Дата оплати: ${r.next_payment_date}\n` +
      `Сума: ${Number(r.amount || 0)} грн`;
    await sendTg(targetChat, msg);
  }

  console.log(`Done. Checked ${rentals.length} active rentals, due/overdue: ${dueRentals.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
