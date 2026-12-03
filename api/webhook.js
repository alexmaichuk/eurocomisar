const SUPABASE_URL = 'https://edzryurrokvreosddqbz.supabase.co';

async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      'apikey': process.env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function tgFetch(method, body) {
  await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

function getKyivDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' });
}

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).send('RentCRM Bot is running');

  try {
    const update = req.body;

    // 1. Обробка натискання кнопки адміном ("Підтвердити оплату")
    if (update.callback_query) {
      const cb = update.callback_query;
      const data = cb.data || '';

      if (data.startsWith('confirm_')) {
        const rentalId = data.replace('confirm_', '');
        const rentals = await sbFetch(`rentals?id=eq.${rentalId}&select=*,clients(name,tg_chat_id),scooters(code)`);
        const rental = rentals?.[0];

        if (rental) {
          const newDate = addDays(rental.next_payment_date, 7);

          // Продовжуємо оренду
          await sbFetch(`rentals?id=eq.${rentalId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              next_payment_date: newDate,
              reminder_sent_date: null,
              screenshot_received_date: null,
              admin_msg_id: null
            })
          });

          // Записуємо дохід у фінансову таблицю transactions
          await sbFetch('transactions', {
            method: 'POST',
            body: JSON.stringify({
              date: getKyivDate(),
              type: 'income',
              category: 'Оренда',
              amount: Number(rental.amount) || 0,
              client_id: rental.client_id,
              scooter_id: rental.scooter_id,
              rental_id: rental.id,
              comment: `Оплата оренди (${rental.scooters?.code || 'скутер'}) через Telegram`
            })
          });

          // Оновлюємо повідомлення у адміна (фото або текст)
          if (cb.message.photo || cb.message.document) {
            await tgFetch('editMessageCaption', {
              chat_id: cb.message.chat.id,
              message_id: cb.message.message_id,
              caption: `${cb.message.caption}\n\n✅ <b>ПІДТВЕРДЖЕНО!</b> Наступна оплата: ${newDate}\n💰 Записано у фінанси: +${rental.amount} ₴`,
              parse_mode: 'HTML'
            });
          } else {
            const oldText = cb.message.text || '';
            const updatedText = oldText.includes('🔴 Не оплачено')
              ? oldText.replace('🔴 Не оплачено', `✅ <b>Оплачено!</b>\n📅 Наступна оплата: <b>${newDate}</b>\n💰 Записано у фінанси: +${rental.amount} ₴`)
              : `${oldText}\n\n✅ <b>ПІДТВЕРДЖЕНО!</b> Наступна оплата: ${newDate}\n💰 Записано у фінанси: +${rental.amount} ₴`;

            await tgFetch('editMessageText', {
              chat_id: cb.message.chat.id,
              message_id: cb.message.message_id,
              text: updatedText,
              parse_mode: 'HTML'
            });
          }

          // Повідомляємо клієнта
          if (rental.clients?.tg_chat_id) {
            await tgFetch('sendMessage', {
              chat_id: rental.clients.tg_chat_id,
              text: `✅ Дякуємо! Вашу оплату за скутер <b>${rental.scooters?.code || ''}</b> підтверджено.\nНаступна дата оплати: <b>${newDate}</b>.`,
              parse_mode: 'HTML'
            });
          }
        }
        await tgFetch('answerCallbackQuery', { callback_query_id: cb.id, text: 'Оплату підтверджено і записано в CRM!' });
      }
      return res.status(200).json({ ok: true });
    }

    // 2. Обробка повідомлень від клієнтів
    const msg = update.message;
    if (!msg) return res.status(200).json({ ok: true });

    const chatId = msg.chat.id;
    const text = msg.text || '';

    // Команда /start <client_id> — прив'язка клієнта
    if (text.startsWith('/start')) {
      const clientId = text.split(' ')[1];
      if (clientId) {
        await sbFetch(`clients?id=eq.${clientId}`, {
          method: 'PATCH',
          body: JSON.stringify({ tg_chat_id: chatId })
        });
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: '👋 Вітаємо! Ваш акаунт успішно підключено до сповіщень про оренду.\n\nКоли прийде час оплати, просто надішліть сюди скріншот квитанції.'
        });
      } else {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: '👋 Привіт! Щоб підключити сповіщення, перейдіть за персональним посиланням від менеджера парку.'
        });
      }
      return res.status(200).json({ ok: true });
    }

    // Отримання скріншоту (фото або файл-квитанція)
    if (msg.photo || msg.document) {
      const clients = await sbFetch(`clients?tg_chat_id=eq.${chatId}`);
      const client = clients?.[0];

      if (!client) {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: '⚠️ Ваш Telegram ще не прив’язаний до профілю. Попросіть у менеджера посилання для підключення.'
        });
        return res.status(200).json({ ok: true });
      }

      const rentals = await sbFetch(`rentals?client_id=eq.${client.id}&status=eq.active&select=*,scooters(code,model)`);
      const rental = rentals?.[0];

      if (!rental) {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: 'У вас зараз немає активної оренди в системі.'
        });
        return res.status(200).json({ ok: true });
      }

      // БЛОКУВАННЯ: якщо нагадування ще не надсилалося (оренда вже оплачена)
      if (!rental.reminder_sent_date) {
        await tgFetch('sendMessage', {
          chat_id: chatId,
          text: `✅ Ваша оренда вже оплачена! Наступна дата оплати: <b>${rental.next_payment_date}</b>.\n\nНадсилати скріншот потрібно лише після отримання нагадування про наступну оплату.`,
          parse_mode: 'HTML'
        });
        return res.status(200).json({ ok: true });
      }

      // Видаляємо попереднє текстове повідомлення "Не оплачено", щоб не було дублів
      if (rental.admin_msg_id && process.env.TG_CHAT_ID) {
        await tgFetch('deleteMessage', {
          chat_id: process.env.TG_CHAT_ID,
          message_id: rental.admin_msg_id
        });
      }

      // Фіксуємо отримання скріншоту та очищаємо admin_msg_id
      await sbFetch(`rentals?id=eq.${rental.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          screenshot_received_date: getKyivDate(),
          admin_msg_id: null
        })
      });

      const caption = `💸 <b>Скріншот оплати!</b>\n👤 Клієнт: ${client.name} (${client.phone})\n🛴 Скутер: ${rental.scooters?.code || '—'} (${rental.scooters?.model || ''})\n💰 Сума: <b>${rental.amount} ₴</b>\n📅 Дата оплати: ${rental.next_payment_date}`;
      const replyMarkup = {
        inline_keyboard: [[{ text: '✅ Підтвердити оплату (+7 дн)', callback_data: `confirm_${rental.id}` }]]
      };

      if (msg.photo) {
        const fileId = msg.photo[msg.photo.length - 1].file_id;
        await tgFetch('sendPhoto', {
          chat_id: process.env.TG_CHAT_ID,
          photo: fileId,
          caption,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        });
      } else if (msg.document) {
        await tgFetch('sendDocument', {
          chat_id: process.env.TG_CHAT_ID,
          document: msg.document.file_id,
          caption,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        });
      }

      await tgFetch('sendMessage', {
        chat_id: chatId,
        text: '⏳ Скріншот отримано і передано менеджеру на перевірку. Очікуйте підтвердження!'
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(200).json({ ok: false });
  }
};
