import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edzryurrokvreosddqbz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || 'sb_publishable_EUdTikEBHQ_fKmAQIroq-w_Czrk_1U0';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN;

export default async function handler(req, res) {
  try {
    if (!BOT_TOKEN) {
      return res.status(500).json({ ok: false, error: 'Не знайдено TELEGRAM_BOT_TOKEN у налаштуваннях Vercel' });
    }

    const db = createClient(SUPABASE_URL, SUPABASE_KEY);

    // Поточна дата за Києвом
    const nowKyiv = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Kyiv' }));
    const todayStr = nowKyiv.toISOString().slice(0, 10);

    // Шукаємо активні оренди, де оплата сьогодні або вже прострочена
    const { data: rentals, error } = await db
      .from('rentals')
      .select('*')
      .eq('status', 'active')
      .lte('next_payment_date', todayStr);

    if (error) throw error;

    let sentCount = 0;

    for (const r of rentals || []) {
      // Пропускаємо, якщо сьогодні вже надсилали
      if (r.reminder_sent_date === todayStr) continue;

      const { data: client } = await db.from('clients').select('*').eq('id', r.client_id).single();
      if (!client || !client.tg_chat_id) continue;

      const { data: scooter } = await db.from('scooters').select('*').eq('id', r.scooter_id).single();

      const text = `🔔 Нагадування про оплату оренди!\n\n` +
        `Скутер: ${scooter ? `${scooter.code} (${scooter.model})` : 'Електроскутер'}\n` +
        `Дата оплати: ${r.next_payment_date}\n` +
        `Сума до сплати: ${r.amount} ₴\n\n` +
        `Якщо ви продовжуєте оренду, будь ласка, здійсніть оплату сьогодні.`;

      const tgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: client.tg_chat_id, text })
      });

      if (tgRes.ok) {
        await db.from('rentals').update({ reminder_sent_date: todayStr }).eq('id', r.id);
        sentCount++;
      }
    }

    return res.status(200).json({ ok: true, checked: (rentals || []).length, sent: sentCount });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
