const SUPABASE_URL = 'https://edzryurrokvreosddqbz.supabase.co';

function getKyivDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  try {
    const { rentalId } = req.body || {};
    if (!rentalId) return res.status(400).json({ ok: false, error: 'Не передано ID оренди' });

    const sbHeaders = {
      'apikey': process.env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json'
    };

    const rRes = await fetch(`${SUPABASE_URL}/rest/v1/rentals?id=eq.${rentalId}&select=*,clients(name,phone,tg_chat_id),scooters(code,model)`, {
      headers: sbHeaders
    });
    const rentals = await rRes.json();
    const rental = rentals?.[0];

    if (!rental) return res.status(404).json({ ok: false, error: 'Оренду не знайдено' });
    if (!rental.clients?.tg_chat_id) {
      return res.status(400).json({ ok: false, error: 'Клієнт ще не підключений до бота' });
    }

    const client = rental.clients;
    const scooterCode = rental.scooters?.code || '—';

    // 1. Надсилаємо нагадування клієнту
    const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: client.tg_chat_id,
        text: `👋 Привіт, ${client.name}!\n\nНагадуємо про оплату оренди скутера <b>${scooterCode}</b> (до ${rental.next_payment_date}).\n💰 Сума до сплати: <b>${rental.amount} ₴</b>\n\nПісля оплати просто надішліть сюди скріншот квитанції.`,
        parse_mode: 'HTML'
      })
    });
    const tgData = await tgRes.json();
    if (!tgData.ok) return res.status(500).json({ ok: false, error: 'Помилка Telegram API' });

    // 2. Надсилаємо картку адміну і запам'ятовуємо її message_id
    let adminMsgId = null;
    if (process.env.TG_CHAT_ID) {
      const adminRes = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: process.env.TG_CHAT_ID,
          text: `📢 <b>Нагадування надіслано</b>\n\n👤 Клієнт: ${client.name}\n🛴 Скутер: ${scooterCode}\n💰 Сума: <b>${rental.amount} ₴</b> (до ${rental.next_payment_date})\n\nСтатус: 🔴 <b>Не оплачено</b>`,
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[
              { text: '✅ Підтвердити оплату (+7 дн)', callback_data: `confirm_${rental.id}` }
            ]]
          }
        })
      });
      const adminData = await adminRes.json();
      adminMsgId = adminData?.result?.message_id || null;
    }

    // 3. Зберігаємо дату нагадування та ID повідомлення адміна
    await fetch(`${SUPABASE_URL}/rest/v1/rentals?id=eq.${rental.id}`, {
      method: 'PATCH',
      headers: sbHeaders,
      body: JSON.stringify({
        reminder_sent_date: getKyivDate(),
        admin_msg_id: adminMsgId
      })
    });

    return res.status(200).json({ ok: true, clientName: client.name });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: 'Внутрішня помилка сервера' });
  }
};
