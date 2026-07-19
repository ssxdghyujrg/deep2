/**
 * ربات فروشگاهی تلگرام پریمیوم و استارز
 * Cloudflare Worker - Single File Build
 */

// ==================== CONFIG (HARDCODED) ====================

// 🔥 توکن بات رو اینجا قرار بدید
const BOT_TOKEN = "7584322383:AAH96SCNxfVidix3sLZx3QZvN2AwiP5jRIA";

// 🔥 آیدی عددی ادمین‌ها رو اینجا قرار بدید (با کاما جدا کنید)
const ADMIN_IDS = [123456789, 987654321]; // نمونه: [123456789, 987654321]

// ==================== TELEGRAM API ====================

async function callTelegram(method, body) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/${method}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) console.error(`Telegram API error [${method}]:`, JSON.stringify(data));
  return data;
}

async function sendMessage(chatId, text, extra = {}) {
  return callTelegram('sendMessage', { chat_id: chatId, text, parse_mode: 'Markdown', ...extra });
}

async function editMessage(chatId, messageId, text, extra = {}) {
  return callTelegram('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'Markdown', ...extra });
}

async function answerCallback(callbackQueryId, text, showAlert = false) {
  return callTelegram('answerCallbackQuery', { callback_query_id: callbackQueryId, text, show_alert: showAlert });
}

async function deleteMessage(chatId, messageId) {
  return callTelegram('deleteMessage', { chat_id: chatId, message_id: messageId });
}

async function sendPhoto(chatId, photoId, caption, extra = {}) {
  return callTelegram('sendPhoto', { chat_id: chatId, photo: photoId, caption, parse_mode: 'Markdown', ...extra });
}

async function copyMessage(toChatId, fromChatId, messageId, extra = {}) {
  return callTelegram('copyMessage', { chat_id: toChatId, from_chat_id: fromChatId, message_id: messageId, ...extra });
}

async function sendToTopic(groupId, threadId, text, extra = {}) {
  if (!groupId || !threadId) return;
  return callTelegram('sendMessage', { chat_id: groupId, message_thread_id: threadId, text, parse_mode: 'Markdown', ...extra });
}

async function createForumTopic(chatId, name, iconColor) {
  return callTelegram('createForumTopic', { chat_id: chatId, name, icon_color: iconColor });
}

// ==================== DATABASE ====================

async function getUser(userId, kv) {
  const data = await kv.get(`user:${userId}`, 'json');
  return data || { id: userId, state: 'idle', stateData: {}, joinedAt: Date.now(), totalOrders: 0, totalSpent: 0, blocked: false };
}

async function saveUser(user, kv) {
  await kv.put(`user:${user.id}`, JSON.stringify(user), { expirationTtl: 60 * 60 * 24 * 365 });
}

async function setState(userId, state, stateData = {}, kv) {
  const user = await getUser(userId, kv);
  user.state = state;
  user.stateData = stateData;
  await saveUser(user, kv);
}

async function getState(userId, kv) {
  const user = await getUser(userId, kv);
  return { state: user.state, stateData: user.stateData || {} };
}

async function createOrder(orderData, kv) {
  const orderId = `ORD-${Date.now()}-${Math.random().toString(36).substr(2, 5).toUpperCase()}`;
  const order = { id: orderId, ...orderData, status: 'pending', createdAt: Date.now(), updatedAt: Date.now(), receiptFileId: null, note: '', adminNote: '' };
  await kv.put(`order:${orderId}`, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 * 90 });

  const userOrders = await kv.get(`userorders:${orderData.userId}`, 'json') || [];
  userOrders.unshift(orderId);
  await kv.put(`userorders:${orderData.userId}`, JSON.stringify(userOrders.slice(0, 50)));

  const allOrders = await kv.get('orders:all', 'json') || [];
  allOrders.unshift(orderId);
  await kv.put('orders:all', JSON.stringify(allOrders.slice(0, 500)));

  const user = await getUser(orderData.userId, kv);
  user.totalOrders = (user.totalOrders || 0) + 1;
  await saveUser(user, kv);

  return order;
}

async function getOrder(orderId, kv) {
  return await kv.get(`order:${orderId}`, 'json');
}

async function updateOrder(orderId, updates, kv) {
  const order = await getOrder(orderId, kv);
  if (!order) return null;
  const updated = { ...order, ...updates, updatedAt: Date.now() };
  await kv.put(`order:${orderId}`, JSON.stringify(updated), { expirationTtl: 60 * 60 * 24 * 90 });
  return updated;
}

async function getUserOrders(userId, kv, limit = 10) {
  const orderIds = await kv.get(`userorders:${userId}`, 'json') || [];
  const orders = await Promise.all(orderIds.slice(0, limit).map(id => getOrder(id, kv)));
  return orders.filter(Boolean);
}

async function getRecentOrders(kv, limit = 20) {
  const allIds = await kv.get('orders:all', 'json') || [];
  const orders = await Promise.all(allIds.slice(0, limit).map(id => getOrder(id, kv)));
  return orders.filter(Boolean);
}

async function getOrdersByStatus(status, kv, limit = 30) {
  const allIds = await kv.get('orders:all', 'json') || [];
  const all = await Promise.all(allIds.slice(0, 100).map(id => getOrder(id, kv)));
  return all.filter(o => o && o.status === status).slice(0, limit);
}

async function getPrices(kv) {
  const prices = await kv.get('settings:prices', 'json');
  return prices || {
    premium: { '1month': { price: 0, label: '۱ ماهه' }, '3month': { price: 0, label: '۳ ماهه' }, '6month': { price: 0, label: '۶ ماهه' }, '12month': { price: 0, label: '۱ ساله' } },
    stars: { '50': { price: 0 }, '100': { price: 0 }, '250': { price: 0 }, '500': { price: 0 }, '1000': { price: 0 } }
  };
}

async function savePrices(prices, kv) {
  await kv.put('settings:prices', JSON.stringify(prices));
}

async function getSettings(kv) {
  const s = await kv.get('settings:main', 'json');
  return s || { paymentInfo: 'شماره کارت: \nبه نام: \nبانک: ', channelId: '', supportUsername: '', groupId: '', topics: {}, botStatus: true, welcomeExtra: '', rules: '' };
}

async function saveSettings(settings, kv) {
  await kv.put('settings:main', JSON.stringify(settings));
}

async function getStats(kv) {
  const allIds = await kv.get('orders:all', 'json') || [];
  const orders = await Promise.all(allIds.slice(0, 200).map(id => getOrder(id, kv)));
  const valid = orders.filter(Boolean);
  const stats = { total: valid.length, pending: 0, paid: 0, processing: 0, done: 0, cancelled: 0, totalRevenue: 0, premiumSold: 0, starsSold: 0 };
  for (const o of valid) {
    stats[o.status] = (stats[o.status] || 0) + 1;
    if (o.status === 'done') {
      stats.totalRevenue += (o.price || 0);
      if (o.type === 'premium') stats.premiumSold++;
      if (o.type === 'stars') stats.starsSold++;
    }
  }
  return stats;
}

async function getAllUserIds(kv) {
  const users = await kv.list({ prefix: 'user:' });
  return users.keys.map(k => k.name.replace('user:', ''));
}

// ==================== CONFIG ====================

const STATES = {
  IDLE: 'idle',
  BUY_PREMIUM_USERNAME: 'buy_premium_username',
  BUY_PREMIUM_CONFIRM: 'buy_premium_confirm',
  BUY_STARS_USERNAME: 'buy_stars_username',
  BUY_STARS_CUSTOM: 'buy_stars_custom',
  BUY_STARS_CONFIRM: 'buy_stars_confirm',
  UPLOAD_RECEIPT: 'upload_receipt',
  ADMIN_SET_PRICE: 'admin_set_price',
  ADMIN_BROADCAST: 'admin_broadcast',
  ADMIN_REPLY_USER: 'admin_reply_user',
  ADMIN_SET_PAYMENT: 'admin_set_payment',
  ADMIN_SET_CHANNEL: 'admin_set_channel',
  ADMIN_SET_SUPPORT: 'admin_set_support',
  ADMIN_SET_RULES: 'admin_set_rules',
  ADMIN_ORDER_NOTE: 'admin_order_note',
  ADMIN_SETUP_GROUP: 'admin_setup_group',
};

const WELCOME_TEXT = `🌟 *به فروشگاه رسمی تلگرام پریمیوم و استارز خوش آمدید!*\n\n✨ ما ارائه‌دهنده:\n• تلگرام پریمیوم اصلی\n• تلگرام استارز رسمی\n\n⚡️ ارسال فوری | قیمت مناسب | پشتیبانی ۲۴ ساعته`;

// ==================== KEYBOARDS ====================

function mainMenuKeyboard() {
  return { inline_keyboard: [
    [{ text: '💎 خرید تلگرام پریمیوم', callback_data: 'menu_premium' }],
    [{ text: '⭐ خرید تلگرام استارز', callback_data: 'menu_stars' }],
    [{ text: '📦 سفارش‌های من', callback_data: 'my_orders' }, { text: '💬 پشتیبانی', callback_data: 'support' }],
    [{ text: '📋 قوانین فروشگاه', callback_data: 'rules' }, { text: '📣 کانال ما', callback_data: 'channel' }],
  ]};
}

function premiumPackagesKeyboard(prices) {
  const p = prices.premium;
  return { inline_keyboard: [
    [{ text: `🥉 ۱ ماهه — ${formatPrice(p['1month']?.price)} تومان`, callback_data: 'buy_premium_1month' }],
    [{ text: `🥈 ۳ ماهه — ${formatPrice(p['3month']?.price)} تومان`, callback_data: 'buy_premium_3month' }],
    [{ text: `🥇 ۶ ماهه — ${formatPrice(p['6month']?.price)} تومان`, callback_data: 'buy_premium_6month' }],
    [{ text: `👑 ۱ ساله — ${formatPrice(p['12month']?.price)} تومان`, callback_data: 'buy_premium_12month' }],
    [{ text: '🔙 بازگشت', callback_data: 'main_menu' }],
  ]};
}

function starsPackagesKeyboard(prices) {
  const s = prices.stars;
  return { inline_keyboard: [
    [{ text: `⭐ ۵۰ استارز — ${formatPrice(s['50']?.price)} تومان`, callback_data: 'buy_stars_50' }, { text: `🌟 ۱۰۰ استارز — ${formatPrice(s['100']?.price)} تومان`, callback_data: 'buy_stars_100' }],
    [{ text: `✨ ۲۵۰ استارز — ${formatPrice(s['250']?.price)} تومان`, callback_data: 'buy_stars_250' }, { text: `💫 ۵۰۰ استارز — ${formatPrice(s['500']?.price)} تومان`, callback_data: 'buy_stars_500' }],
    [{ text: `🌠 ۱۰۰۰ استارز — ${formatPrice(s['1000']?.price)} تومان`, callback_data: 'buy_stars_1000' }],
    [{ text: '🔢 مقدار دلخواه', callback_data: 'buy_stars_custom' }],
    [{ text: '🔙 بازگشت', callback_data: 'main_menu' }],
  ]};
}

function receiptSentKeyboard() {
  return { inline_keyboard: [[{ text: '🏠 بازگشت به منو', callback_data: 'main_menu' }, { text: '📦 سفارش‌های من', callback_data: 'my_orders' }]] };
}

function myOrdersKeyboard(orders) {
  const rows = orders.slice(0, 8).map(o => ([{ text: `${statusEmoji(o.status)} ${o.id} — ${typeLabel(o.type)}`, callback_data: `order_detail_${o.id}` }]));
  rows.push([{ text: '🔙 بازگشت', callback_data: 'main_menu' }]);
  return { inline_keyboard: rows };
}

function orderDetailKeyboard(order, isAdm = false) {
  const rows = [];
  if (order.status === 'pending') {
    rows.push([{ text: '📤 ارسال رسید', callback_data: `upload_receipt_${order.id}` }, { text: '❌ لغو سفارش', callback_data: `cancel_order_${order.id}` }]);
  }
  if (isAdm) {
    rows.push([{ text: '✅ تایید پرداخت', callback_data: `admin_confirm_pay_${order.id}` }, { text: '⚙️ تغییر وضعیت', callback_data: `admin_change_status_${order.id}` }]);
    rows.push([{ text: '📝 افزودن یادداشت', callback_data: `admin_note_${order.id}` }, { text: '❌ لغو سفارش', callback_data: `admin_cancel_${order.id}` }]);
    rows.push([{ text: '💬 پیام به کاربر', callback_data: `admin_msg_user_${order.id}` }]);
  }
  rows.push([{ text: '🔙 بازگشت', callback_data: 'my_orders' }]);
  return { inline_keyboard: rows };
}

function statusChangeKeyboard(orderId) {
  return { inline_keyboard: [
    [{ text: '⏳ در انتظار', callback_data: `set_status_${orderId}_pending` }, { text: '💰 پرداخت شده', callback_data: `set_status_${orderId}_paid` }],
    [{ text: '⚙️ در پردازش', callback_data: `set_status_${orderId}_processing` }, { text: '✅ تحویل داده شد', callback_data: `set_status_${orderId}_done` }],
    [{ text: '❌ لغو شده', callback_data: `set_status_${orderId}_cancelled` }],
    [{ text: '🔙 بازگشت', callback_data: `order_detail_${orderId}` }],
  ]};
}

function adminMainKeyboard() {
  return { inline_keyboard: [
    [{ text: '📊 آمار کلی', callback_data: 'admin_stats' }, { text: '📦 سفارش‌های اخیر', callback_data: 'admin_orders' }],
    [{ text: '💰 قیمت‌گذاری', callback_data: 'admin_prices' }, { text: '⚙️ تنظیمات', callback_data: 'admin_settings' }],
    [{ text: '👥 مدیریت کاربران', callback_data: 'admin_users' }, { text: '📣 ارسال همگانی', callback_data: 'admin_broadcast' }],
    [{ text: '🗂 سفارش‌ها بر اساس وضعیت', callback_data: 'admin_orders_by_status' }],
    [{ text: '🏠 منوی اصلی', callback_data: 'main_menu' }],
  ]};
}

function adminOrdersKeyboard() {
  return { inline_keyboard: [
    [{ text: '⏳ در انتظار پرداخت', callback_data: 'admin_orders_status_pending' }, { text: '💰 پرداخت شده', callback_data: 'admin_orders_status_paid' }],
    [{ text: '⚙️ در پردازش', callback_data: 'admin_orders_status_processing' }, { text: '✅ تحویل داده شده', callback_data: 'admin_orders_status_done' }],
    [{ text: '❌ لغو شده', callback_data: 'admin_orders_status_cancelled' }, { text: '🔄 آخرین سفارش‌ها', callback_data: 'admin_recent_orders' }],
    [{ text: '🔙 بازگشت', callback_data: 'admin_panel' }],
  ]};
}

function adminPricesKeyboard() {
  return { inline_keyboard: [
    [{ text: '💎 قیمت پریمیوم', callback_data: 'admin_price_premium' }, { text: '⭐ قیمت استارز', callback_data: 'admin_price_stars' }],
    [{ text: '🔙 بازگشت', callback_data: 'admin_panel' }],
  ]};
}

function adminPremiumPriceKeyboard() {
  return { inline_keyboard: [
    [{ text: '🥉 قیمت ۱ ماهه', callback_data: 'set_price_premium_1month' }],
    [{ text: '🥈 قیمت ۳ ماهه', callback_data: 'set_price_premium_3month' }],
    [{ text: '🥇 قیمت ۶ ماهه', callback_data: 'set_price_premium_6month' }],
    [{ text: '👑 قیمت ۱ ساله', callback_data: 'set_price_premium_12month' }],
    [{ text: '🔙 بازگشت', callback_data: 'admin_prices' }],
  ]};
}

function adminStarsPriceKeyboard() {
  return { inline_keyboard: [
    [{ text: '⭐ ۵۰ استارز', callback_data: 'set_price_stars_50' }, { text: '🌟 ۱۰۰ استارز', callback_data: 'set_price_stars_100' }],
    [{ text: '✨ ۲۵۰ استارز', callback_data: 'set_price_stars_250' }, { text: '💫 ۵۰۰ استارز', callback_data: 'set_price_stars_500' }],
    [{ text: '🌠 ۱۰۰۰ استارز', callback_data: 'set_price_stars_1000' }],
    [{ text: '🔙 بازگشت', callback_data: 'admin_prices' }],
  ]};
}

function adminSettingsKeyboard() {
  return { inline_keyboard: [
    [{ text: '💳 اطلاعات پرداخت', callback_data: 'admin_set_payment' }, { text: '📣 کانال ما', callback_data: 'admin_set_channel' }],
    [{ text: '💬 پشتیبانی', callback_data: 'admin_set_support' }, { text: '📝 قوانین', callback_data: 'admin_set_rules' }],
    [{ text: '🗂 تنظیم گروه لاگ', callback_data: 'admin_setup_group' }],
    [{ text: '🔛 وضعیت ربات', callback_data: 'admin_toggle_bot' }],
    [{ text: '🔙 بازگشت', callback_data: 'admin_panel' }],
  ]};
}

function adminReceiptKeyboard(orderId) {
  return { inline_keyboard: [
    [{ text: '✅ تایید پرداخت', callback_data: `admin_confirm_pay_${orderId}` }, { text: '❌ رد پرداخت', callback_data: `admin_reject_pay_${orderId}` }],
    [{ text: '📋 جزئیات سفارش', callback_data: `order_detail_${orderId}` }],
  ]};
}

function setupGroupKeyboard(settings) {
  const topics = settings.topics || {};
  return { inline_keyboard: [
    [{ text: topics.new_orders ? '✅ سفارش‌های جدید' : '➕ سفارش‌های جدید', callback_data: 'setup_topic_new_orders' }],
    [{ text: topics.paid_orders ? '✅ پرداخت‌شده‌ها' : '➕ پرداخت‌شده‌ها', callback_data: 'setup_topic_paid_orders' }],
    [{ text: topics.done_orders ? '✅ تحویل‌شده‌ها' : '➕ تحویل‌شده‌ها', callback_data: 'setup_topic_done_orders' }],
    [{ text: topics.cancelled ? '✅ لغوشده‌ها' : '➕ لغوشده‌ها', callback_data: 'setup_topic_cancelled' }],
    [{ text: topics.reports ? '✅ گزارش‌ها' : '➕ گزارش‌ها', callback_data: 'setup_topic_reports' }],
    [{ text: topics.support ? '✅ پشتیبانی' : '➕ پشتیبانی', callback_data: 'setup_topic_support' }],
    [{ text: '🔙 بازگشت', callback_data: 'admin_settings' }],
  ]};
}

function formatPrice(price) {
  if (!price) return '---';
  return Number(price).toLocaleString('fa-IR');
}

function statusEmoji(status) {
  return { pending: '⏳', paid: '💰', processing: '⚙️', done: '✅', cancelled: '❌' }[status] || '❓';
}

function typeLabel(type) {
  return type === 'premium' ? 'پریمیوم 💎' : 'استارز ⭐';
}

function statusLabel(status) {
  return { pending: '⏳ در انتظار پرداخت', paid: '💰 پرداخت شده', processing: '⚙️ در حال پردازش', done: '✅ تحویل داده شده', cancelled: '❌ لغو شده' }[status] || status;
}

// ==================== TEXT BUILDERS ====================

function buildOrderText(order, user) {
  const tLabel = order.type === 'premium' ? `پریمیوم 💎 (${order.packageLabel || order.package})` : `استارز ⭐ (${order.amount} عدد)`;
  return `🆔 شناسه: \`${order.id}\`\n👤 کاربر: ${user.firstName || ''} ${user.username ? `(@${user.username})` : ''} [${user.id}]\n📦 نوع: ${tLabel}\n🎯 آیدی/یوزرنیم مقصد: \`${order.target}\`\n💰 مبلغ: ${Number(order.price || 0).toLocaleString()} تومان\n📊 وضعیت: ${statusLabel(order.status)}\n📅 تاریخ: ${new Date(order.createdAt).toLocaleString('fa-IR')}` + (order.adminNote ? `\n\n📝 یادداشت ادمین: ${order.adminNote}` : '');
}

function buildConfirmText(order, settings) {
  const tLabel = order.type === 'premium' ? `تلگرام پریمیوم ${order.packageLabel || order.package} 💎` : `${order.amount} تلگرام استارز ⭐`;
  return `✅ *سفارش شما ثبت شد*\n\n🆔 شناسه سفارش: \`${order.id}\`\n📦 محصول: ${tLabel}\n🎯 آیدی/یوزرنیم: \`${order.target}\`\n💰 مبلغ قابل پرداخت: *${Number(order.price || 0).toLocaleString()} تومان*\n\n━━━━━━━━━━━━━━━━━━━\n💳 *اطلاعات پرداخت:*\n${settings.paymentInfo || '⚠️ اطلاعات پرداخت توسط ادمین هنوز تنظیم نشده'}\n━━━━━━━━━━━━━━━━━━━\n\n📤 پس از پرداخت، تصویر رسید را ارسال کنید.`;
}

// ==================== LOGGER ====================

function buildOrderLog(title, order, user) {
  const name = (user.firstName || '') + (user.username ? ` (@${user.username})` : '') + ` [${user.id}]`;
  return `${title}\n\n🆔 شناسه سفارش: \`${order.id}\`\n👤 کاربر: ${name}\n📦 نوع: ${order.type === 'premium' ? 'پریمیوم 💎' : 'استارز ⭐'}\n🎯 مشخصات: ${order.target || '-'}\n💰 مبلغ: ${Number(order.price || 0).toLocaleString()} تومان\n📅 زمان: ${new Date(order.createdAt).toLocaleString('fa-IR')}`;
}

async function logNewOrder(order, user, kv) {
  const settings = await getSettings(kv);
  if (!settings.groupId || !settings.topics?.new_orders) return;
  await sendToTopic(settings.groupId, settings.topics.new_orders, buildOrderLog('🆕 سفارش جدید', order, user));
}

async function logStatusChange(order, user, newStatus, kv) {
  const settings = await getSettings(kv);
  if (!settings.groupId) return;
  const topicMap = { paid: 'paid_orders', done: 'done_orders', cancelled: 'cancelled', processing: 'paid_orders' };
  const topicKey = topicMap[newStatus];
  if (!topicKey || !settings.topics?.[topicKey]) return;
  const statusTitles = { paid: '💰 پرداخت تایید شد', processing: '⚙️ در حال پردازش', done: '✅ تحویل داده شد', cancelled: '❌ لغو شد' };
  await sendToTopic(settings.groupId, settings.topics[topicKey], buildOrderLog(statusTitles[newStatus] || newStatus, order, user));
}

async function logReceipt(order, user, receiptMsgId, fromChatId, kv) {
  const settings = await getSettings(kv);
  if (!settings.groupId || !settings.topics?.paid_orders) return;
  const header = `📤 *رسید پرداخت ارسال شد*\n\n🆔 سفارش: \`${order.id}\`\n👤 کاربر: ${user.firstName || ''} (@${user.username || '-'}) [${user.id}]\n📦 نوع: ${order.type === 'premium' ? 'پریمیوم 💎' : 'استارز ⭐'}\n💰 مبلغ: ${Number(order.price).toLocaleString()} تومان`;
  await callTelegram('forwardMessage', { chat_id: settings.groupId, from_chat_id: fromChatId, message_id: receiptMsgId, message_thread_id: settings.topics.paid_orders });
  await sendToTopic(settings.groupId, settings.topics.paid_orders, header);
}

async function logDailyReport(stats, kv) {
  const settings = await getSettings(kv);
  if (!settings.groupId || !settings.topics?.reports) return;
  const text = `📊 *گزارش آماری ربات*\n\n📦 کل سفارش‌ها: ${stats.total}\n⏳ در انتظار: ${stats.pending}\n💰 پرداخت شده: ${stats.paid}\n⚙️ در پردازش: ${stats.processing}\n✅ تحویل شده: ${stats.done}\n❌ لغو شده: ${stats.cancelled}\n\n💎 پریمیوم فروخته‌شده: ${stats.premiumSold}\n⭐ استارز فروخته‌شده: ${stats.starsSold}\n💵 درآمد کل: ${Number(stats.totalRevenue).toLocaleString()} تومان`;
  await sendToTopic(settings.groupId, settings.topics.reports, text);
}

// ==================== ADMIN HELPERS ====================

function getAdminIds() {
  return ADMIN_IDS;
}

function isAdmin(userId) {
  return ADMIN_IDS.includes(Number(userId));
}

// ==================== MESSAGE HANDLER ====================

async function handleMessage(msg, kv) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text || '';
  const isAdm = isAdmin(userId);

  const settings = await getSettings(kv);
  if (!settings.botStatus && !isAdm) {
    await sendMessage(chatId, '⚠️ ربات موقتاً در دسترس نیست. لطفاً بعداً تلاش کنید.');
    return;
  }

  const user = await getUser(userId, kv);
  user.firstName = msg.from.first_name || '';
  user.lastName = msg.from.last_name || '';
  user.username = msg.from.username || '';
  await saveUser(user, kv);

  if (text === '/start') {
    await setState(userId, STATES.IDLE, {}, kv);
    const welcomeText = WELCOME_TEXT + (settings.welcomeExtra ? `\n\n${settings.welcomeExtra}` : '');
    await sendMessage(chatId, welcomeText, { reply_markup: mainMenuKeyboard() });
    if (isAdm) await sendMessage(chatId, '👑 *پنل ادمین* - برای دسترسی /admin را ارسال کنید.');
    return;
  }

  if (text === '/admin' && isAdm) {
    const stats = await getStats(kv);
    await sendMessage(chatId, `👑 *پنل مدیریت ربات*\n\n📦 سفارش‌های امروز: ${stats.total}\n✅ تحویل‌شده: ${stats.done} | ⏳ در انتظار: ${stats.pending}`, { reply_markup: adminMainKeyboard() });
    return;
  }

  if (text === '/stats' && isAdm) {
    const stats = await getStats(kv);
    await sendMessage(chatId, `📊 *آمار کلی ربات*\n\n📦 کل سفارش‌ها: ${stats.total}\n⏳ در انتظار: ${stats.pending}\n💰 پرداخت‌شده: ${stats.paid}\n⚙️ در پردازش: ${stats.processing}\n✅ تحویل‌شده: ${stats.done}\n❌ لغوشده: ${stats.cancelled}\n\n💎 پریمیوم فروخته‌شده: ${stats.premiumSold}\n⭐ استارز فروخته‌شده: ${stats.starsSold}\n💵 درآمد کل: ${Number(stats.totalRevenue).toLocaleString()} تومان`, { reply_markup: adminMainKeyboard() });
    return;
  }

  const { state, stateData } = await getState(userId, kv);

  if (state === STATES.BUY_PREMIUM_USERNAME) {
    if (!text || text.length < 3) { await sendMessage(chatId, '⚠️ لطفاً یوزرنیم یا آیدی تلگرام معتبر وارد کنید:'); return; }
    const target = text.replace('@', '').trim();
    const prices = await getPrices(kv);
    const pkg = stateData.package;
    const price = prices.premium[pkg]?.price;
    if (!price || price === 0) { await sendMessage(chatId, '⚠️ قیمت این بسته هنوز تنظیم نشده. لطفاً با پشتیبانی تماس بگیرید.', { reply_markup: mainMenuKeyboard() }); return; }
    const pkgLabels = { '1month': '۱ ماهه', '3month': '۳ ماهه', '6month': '۶ ماهه', '12month': '۱ ساله' };
    await setState(userId, STATES.IDLE, {}, kv);
    const order = await createOrder({ userId, type: 'premium', package: pkg, packageLabel: pkgLabels[pkg], target, price, status: 'pending' }, kv);
    const confirmText = buildConfirmText(order, settings);
    await sendMessage(chatId, confirmText, { reply_markup: { inline_keyboard: [[{ text: '💳 اطلاعات پرداخت را دیدم - ارسال رسید', callback_data: `upload_receipt_${order.id}` }], [{ text: '❌ لغو سفارش', callback_data: `cancel_order_${order.id}` }]] } });
    await logNewOrder(order, { ...user, id: userId }, kv);
    const adminText = `🆕 *سفارش جدید*\n\n` + buildOrderText(order, { ...user, id: userId });
    for (const adminId of getAdminIds()) await sendMessage(adminId, adminText, { reply_markup: { inline_keyboard: [[{ text: '📋 مشاهده سفارش', callback_data: `order_detail_${order.id}` }]] } });
    return;
  }

  if (state === STATES.BUY_STARS_USERNAME) {
    if (!text || text.length < 3) { await sendMessage(chatId, '⚠️ لطفاً یوزرنیم یا آیدی تلگرام معتبر وارد کنید:'); return; }
    const target = text.replace('@', '').trim();
    const prices = await getPrices(kv);
    const amount = stateData.amount;
    const price = stateData.customPrice || prices.stars[String(amount)]?.price;
    if (!price || price === 0) { await sendMessage(chatId, '⚠️ قیمت این مقدار هنوز تنظیم نشده. لطفاً با پشتیبانی تماس بگیرید.', { reply_markup: mainMenuKeyboard() }); return; }
    await setState(userId, STATES.IDLE, {}, kv);
    const order = await createOrder({ userId, type: 'stars', amount, target, price, status: 'pending' }, kv);
    await sendMessage(chatId, buildConfirmText(order, settings), { reply_markup: { inline_keyboard: [[{ text: '💳 اطلاعات پرداخت را دیدم - ارسال رسید', callback_data: `upload_receipt_${order.id}` }], [{ text: '❌ لغو سفارش', callback_data: `cancel_order_${order.id}` }]] } });
    await logNewOrder(order, { ...user, id: userId }, kv);
    for (const adminId of getAdminIds()) await sendMessage(adminId, `🆕 *سفارش جدید*\n\n` + buildOrderText(order, { ...user, id: userId }), { reply_markup: { inline_keyboard: [[{ text: '📋 مشاهده سفارش', callback_data: `order_detail_${order.id}` }]] } });
    return;
  }

  if (state === STATES.BUY_STARS_CUSTOM) {
    const amount = parseInt(text);
    if (isNaN(amount) || amount < 1 || amount > 100000) { await sendMessage(chatId, '⚠️ لطفاً یک عدد معتبر بین ۱ تا ۱۰۰٬۰۰۰ وارد کنید:'); return; }
    await sendMessage(chatId, `✅ مقدار ${amount} استارز انتخاب شد.\n\nحالا یوزرنیم یا آیدی عددی تلگرام که استارز برایش ارسال شود را وارد کنید:`);
    await setState(userId, STATES.BUY_STARS_USERNAME, { ...stateData, amount, isCustom: true }, kv);
    return;
  }

  if (state === STATES.UPLOAD_RECEIPT) {
    const orderId = stateData.orderId;
    if (!orderId) { await setState(userId, STATES.IDLE, {}, kv); await sendMessage(chatId, '⚠️ خطا در دریافت شماره سفارش.', { reply_markup: mainMenuKeyboard() }); return; }
    const order = await getOrder(orderId, kv);
    if (!order || order.status === 'cancelled') { await setState(userId, STATES.IDLE, {}, kv); await sendMessage(chatId, '❌ این سفارش لغو یا نامعتبر است.', { reply_markup: mainMenuKeyboard() }); return; }
    const photo = msg.photo?.[msg.photo.length - 1];
    const document = msg.document;
    const fileId = photo?.file_id || document?.file_id;
    if (!fileId && !msg.text) { await sendMessage(chatId, '⚠️ لطفاً تصویر یا فایل رسید پرداخت را ارسال کنید:'); return; }
    await updateOrder(orderId, { receiptFileId: fileId || null, receiptText: msg.text || null, status: 'paid' }, kv);
    await setState(userId, STATES.IDLE, {}, kv);
    await sendMessage(chatId, `✅ *رسید پرداخت شما دریافت شد!*\n\n🆔 سفارش: \`${orderId}\`\n⏳ در حال بررسی توسط تیم ما...\n\nبه زودی سفارش شما تحویل داده خواهد شد.`, { reply_markup: receiptSentKeyboard() });
    const adminText = `💰 *رسید پرداخت دریافت شد*\n\n🆔 سفارش: \`${orderId}\`\n👤 کاربر: ${user.firstName} (@${user.username || '-'}) [${userId}]\n💵 مبلغ: ${Number(order.price).toLocaleString()} تومان`;
    for (const adminId of getAdminIds()) {
      if (fileId && photo) await sendPhoto(adminId, fileId, adminText, { reply_markup: adminReceiptKeyboard(orderId) });
      else await sendMessage(adminId, adminText + (msg.text ? `\n\n📝 متن رسید:\n${msg.text}` : ''), { reply_markup: adminReceiptKeyboard(orderId) });
    }
    await logReceipt(order, { ...user, id: userId }, msg.message_id, chatId, kv);
    return;
  }

  // ادمین states
  if (isAdm) {
    if (state === STATES.ADMIN_SET_PRICE) {
      const price = parseInt(text.replace(/,|٬|،/g, ''));
      if (isNaN(price) || price < 0) { await sendMessage(chatId, '⚠️ لطفاً یک عدد معتبر وارد کنید (مثلاً: 150000):'); return; }
      const prices = await getPrices(kv);
      const { type, key } = stateData;
      if (!prices[type]) prices[type] = {};
      if (!prices[type][key]) prices[type][key] = {};
      prices[type][key].price = price;
      await savePrices(prices, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, `✅ قیمت با موفقیت تنظیم شد:\n${type === 'premium' ? key : key + ' استارز'} ← ${Number(price).toLocaleString()} تومان`, { reply_markup: adminPricesKeyboard() });
      return;
    }
    if (state === STATES.ADMIN_BROADCAST) {
      await setState(userId, STATES.IDLE, {}, kv);
      const userIds = await getAllUserIds(kv);
      await sendMessage(chatId, `⏳ در حال ارسال به ${userIds.length} کاربر...`);
      let sent = 0, failed = 0;
      for (const uid of userIds) { try { await copyMessage(uid, chatId, msg.message_id); sent++; await new Promise(r => setTimeout(r, 50)); } catch { failed++; } }
      await sendMessage(chatId, `✅ ارسال همگانی انجام شد\n✔️ موفق: ${sent}\n❌ ناموفق: ${failed}`, { reply_markup: adminMainKeyboard() });
      return;
    }
    if (state === STATES.ADMIN_REPLY_USER) {
      const targetUserId = stateData.targetUserId;
      await setState(userId, STATES.IDLE, {}, kv);
      try { await copyMessage(targetUserId, chatId, msg.message_id); await sendMessage(chatId, '✅ پیام برای کاربر ارسال شد.', { reply_markup: adminMainKeyboard() }); }
      catch { await sendMessage(chatId, '❌ خطا در ارسال پیام.', { reply_markup: adminMainKeyboard() }); }
      return;
    }
    if (state === STATES.ADMIN_SET_PAYMENT) {
      const s = await getSettings(kv); s.paymentInfo = text; await saveSettings(s, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, '✅ اطلاعات پرداخت ذخیره شد.', { reply_markup: adminMainKeyboard() }); return;
    }
    if (state === STATES.ADMIN_SET_CHANNEL) {
      const s = await getSettings(kv); s.channelId = text.trim(); await saveSettings(s, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, `✅ آیدی کانال ذخیره شد: ${text}`, { reply_markup: adminMainKeyboard() }); return;
    }
    if (state === STATES.ADMIN_SET_SUPPORT) {
      const s = await getSettings(kv); s.supportUsername = text.replace('@', '').trim(); await saveSettings(s, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, `✅ یوزرنیم پشتیبانی ذخیره شد: @${s.supportUsername}`, { reply_markup: adminMainKeyboard() }); return;
    }
    if (state === STATES.ADMIN_SET_RULES) {
      const s = await getSettings(kv); s.rules = text; await saveSettings(s, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, '✅ قوانین فروشگاه ذخیره شد.', { reply_markup: adminMainKeyboard() }); return;
    }
    if (state === STATES.ADMIN_ORDER_NOTE) {
      await updateOrder(stateData.orderId, { adminNote: text }, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, `✅ یادداشت برای سفارش \`${stateData.orderId}\` ذخیره شد.`);
      return;
    }
    if (state === STATES.ADMIN_SETUP_GROUP) {
      const groupId = text.trim();
      const s = await getSettings(kv); s.groupId = groupId; await saveSettings(s, kv);
      await setState(userId, STATES.IDLE, {}, kv);
      await sendMessage(chatId, `✅ آیدی گروه ذخیره شد: \`${groupId}\`\n\nحالا می‌توانید تاپیک‌ها را تنظیم کنید:`, { reply_markup: setupGroupKeyboard(s) });
      return;
    }
  }

  await sendMessage(chatId, '🏠 لطفاً از منوی زیر انتخاب کنید:', { reply_markup: mainMenuKeyboard() });
}

// ==================== CALLBACK HANDLER ====================

async function handleCallback(cb, kv) {
  const chatId = cb.message.chat.id;
  const msgId = cb.message.message_id;
  const userId = cb.from.id;
  const data = cb.data;
  const isAdm = isAdmin(userId);

  const answer = (text, alert = false) => answerCallback(cb.id, text, alert);
  const edit = (text, kb) => editMessage(chatId, msgId, text, kb ? { reply_markup: kb } : {});
  const send = (text, kb) => sendMessage(chatId, text, kb ? { reply_markup: kb } : {});

  if (data === 'main_menu') { await answer(); await edit('🏠 *منوی اصلی فروشگاه*\n\nانتخاب کنید:', mainMenuKeyboard()); return; }

  if (data === 'rules') {
    await answer();
    const settings = await getSettings(kv);
    const rules = settings.rules || `📋 *قوانین فروشگاه*\n\n۱. پس از ثبت سفارش مشخصات پرداخت ارسال می‌شود\n۲. پس از پرداخت، رسید را ارسال کنید\n۳. پس از تایید، سفارش تحویل داده می‌شود\n۴. در صورت عدم ارسال، وجه عودت داده می‌شود`;
    await edit(rules, { inline_keyboard: [[{ text: '🔙 بازگشت', callback_data: 'main_menu' }]] }); return;
  }

  if (data === 'channel') {
    await answer();
    const settings = await getSettings(kv);
    await edit(settings.channelId ? `📣 کانال ما:\nt.me/${settings.channelId.replace('@', '')}` : '⚠️ کانال هنوز تنظیم نشده', { inline_keyboard: [[{ text: '🔙 بازگشت', callback_data: 'main_menu' }]] }); return;
  }

  if (data === 'support') {
    await answer();
    const settings = await getSettings(kv);
    const supportText = settings.supportUsername ? `💬 *پشتیبانی ۲۴/۷*\n\n👤 @${settings.supportUsername}` : '💬 *پشتیبانی*\n\nبرای ارتباط با پشتیبانی با ادمین در ارتباط باشید.';
    await edit(supportText, { inline_keyboard: [settings.supportUsername ? [{ text: '💬 تماس با پشتیبانی', url: `https://t.me/${settings.supportUsername}` }] : [], [{ text: '🔙 بازگشت', callback_data: 'main_menu' }]].filter(r => r.length > 0) }); return;
  }

  if (data === 'menu_premium') { await answer(); const prices = await getPrices(kv); await edit('💎 *بسته‌های تلگرام پریمیوم*\n\nیک بسته انتخاب کنید:', premiumPackagesKeyboard(prices)); return; }

  if (data.startsWith('buy_premium_')) {
    const pkg = data.replace('buy_premium_', '');
    const prices = await getPrices(kv);
    const pkgInfo = prices.premium[pkg];
    if (!pkgInfo || !pkgInfo.price) { await answer('⚠️ این بسته موقتاً در دسترس نیست', true); return; }
    await answer();
    await setState(userId, STATES.BUY_PREMIUM_USERNAME, { package: pkg }, kv);
    await edit(`💎 *پریمیوم ${pkgInfo.label || pkg}*\n\n💰 قیمت: *${formatPrice(pkgInfo.price)} تومان*\n\n🎯 *یوزرنیم یا آیدی عددی* تلگرام مقصد را وارد کنید:\n_(مثال: @username یا 123456789)_`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'menu_premium' }]] }); return;
  }

  if (data === 'menu_stars') { await answer(); const prices = await getPrices(kv); await edit('⭐ *بسته‌های تلگرام استارز*\n\nیک بسته انتخاب کنید:', starsPackagesKeyboard(prices)); return; }

  if (data === 'buy_stars_custom') { await answer(); await setState(userId, STATES.BUY_STARS_CUSTOM, {}, kv); await edit(`🔢 *مقدار دلخواه استارز*\n\nتعداد استارز مورد نظر را وارد کنید:\n_(بین ۱ تا ۱۰۰٬۰۰۰)_`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'menu_stars' }]] }); return; }

  if (data.startsWith('buy_stars_')) {
    const amount = parseInt(data.replace('buy_stars_', ''));
    const prices = await getPrices(kv);
    const pkgInfo = prices.stars[String(amount)];
    if (!pkgInfo || !pkgInfo.price) { await answer('⚠️ این بسته موقتاً در دسترس نیست', true); return; }
    await answer();
    await setState(userId, STATES.BUY_STARS_USERNAME, { amount }, kv);
    await edit(`⭐ *${amount} تلگرام استارز*\n\n💰 قیمت: *${formatPrice(pkgInfo.price)} تومان*\n\n🎯 *یوزرنیم یا آیدی عددی* تلگرام مقصد را وارد کنید:\n_(مثال: @username یا 123456789)_`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'menu_stars' }]] }); return;
  }

  if (data.startsWith('upload_receipt_')) {
    const orderId = data.replace('upload_receipt_', '');
    await answer();
    await setState(userId, STATES.UPLOAD_RECEIPT, { orderId }, kv);
    await edit(`📤 *ارسال رسید پرداخت*\n\nشناسه سفارش: \`${orderId}\`\n\nلطفاً تصویر رسید پرداخت را ارسال کنید:`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: `order_detail_${orderId}` }]] }); return;
  }

  if (data.startsWith('cancel_order_')) {
    const orderId = data.replace('cancel_order_', '');
    await answer();
    const order = await getOrder(orderId, kv);
    if (!order || (order.userId !== userId && !isAdm)) { await answer('❌ دسترسی ندارید', true); return; }
    await updateOrder(orderId, { status: 'cancelled' }, kv);
    await setState(userId, STATES.IDLE, {}, kv);
    await edit(`❌ *سفارش لغو شد*\n\nشناسه: \`${orderId}\``, mainMenuKeyboard());
    const user = await getUser(userId, kv);
    for (const adminId of getAdminIds()) await sendMessage(adminId, `❌ *سفارش لغو شد*\n\n🆔 \`${orderId}\`\n👤 ${user.firstName} [${userId}]`);
    return;
  }

  if (data === 'my_orders') {
    await answer();
    const orders = await getUserOrders(userId, kv, 8);
    if (!orders.length) { await edit('📦 *سفارش‌های شما*\n\nهنوز سفارشی ندارید!', { inline_keyboard: [[{ text: '💎 خرید پریمیوم', callback_data: 'menu_premium' }], [{ text: '⭐ خرید استارز', callback_data: 'menu_stars' }], [{ text: '🔙 بازگشت', callback_data: 'main_menu' }]] }); return; }
    await edit('📦 *سفارش‌های شما*\n\nیک سفارش انتخاب کنید:', myOrdersKeyboard(orders)); return;
  }

  if (data.startsWith('order_detail_')) {
    const orderId = data.replace('order_detail_', '');
    await answer();
    const order = await getOrder(orderId, kv);
    if (!order) { await edit('❌ سفارش یافت نشد.', mainMenuKeyboard()); return; }
    if (order.userId !== userId && !isAdm) { await answer('❌ دسترسی ندارید', true); return; }
    const tInfo = order.type === 'premium' ? `پریمیوم 💎 ${order.packageLabel || ''}` : `استارز ⭐ (${order.amount} عدد)`;
    const text = `📋 *جزئیات سفارش*\n\n🆔 شناسه: \`${order.id}\`\n📦 نوع: ${tInfo}\n🎯 مقصد: \`${order.target}\`\n💰 مبلغ: ${Number(order.price || 0).toLocaleString()} تومان\n📊 وضعیت: ${statusLabel(order.status)}\n📅 ثبت: ${new Date(order.createdAt).toLocaleString('fa-IR')}` + (order.adminNote ? `\n\n📝 یادداشت: ${order.adminNote}` : '');
    await edit(text, orderDetailKeyboard(order, isAdm)); return;
  }

  if (!isAdm) { await answer('⛔ دسترسی ندارید', true); return; }

  // ==================== ADMIN CALLBACKS ====================

  if (data === 'admin_panel') { await answer(); const stats = await getStats(kv); await edit(`👑 *پنل مدیریت*\n\n📦 سفارش‌ها: ${stats.total} | ✅ تحویل: ${stats.done} | ⏳ انتظار: ${stats.pending}`, adminMainKeyboard()); return; }

  if (data === 'admin_stats') { await answer(); const stats = await getStats(kv); await edit(`📊 *آمار کلی*\n\n📦 کل: ${stats.total}\n⏳ انتظار: ${stats.pending}\n💰 پرداخت‌شده: ${stats.paid}\n⚙️ پردازش: ${stats.processing}\n✅ تحویل: ${stats.done}\n❌ لغو: ${stats.cancelled}\n\n💎 پریمیوم: ${stats.premiumSold}\n⭐ استارز: ${stats.starsSold}\n💵 درآمد: ${Number(stats.totalRevenue).toLocaleString()} تومان`, { inline_keyboard: [[{ text: '📣 ارسال گزارش به گروه', callback_data: 'admin_send_report' }], [{ text: '🔙 بازگشت', callback_data: 'admin_panel' }]] }); return; }

  if (data === 'admin_send_report') { await answer('در حال ارسال...'); const stats = await getStats(kv); await logDailyReport(stats, kv); await answer('✅ گزارش به گروه ارسال شد', true); return; }

  if (data === 'admin_orders' || data === 'admin_orders_by_status') { await answer(); await edit('🗂 *مدیریت سفارش‌ها*\n\nفیلتر وضعیت را انتخاب کنید:', adminOrdersKeyboard()); return; }

  if (data === 'admin_recent_orders') { await answer(); const orders = await getRecentOrders(kv, 10); if (!orders.length) { await edit('📦 هیچ سفارشی ثبت نشده.', { inline_keyboard: [[{ text: '🔙 بازگشت', callback_data: 'admin_panel' }]] }); return; } await edit(`📦 *آخرین ${orders.length} سفارش:*`, myOrdersKeyboard(orders)); return; }

  if (data.startsWith('admin_orders_status_')) { const status = data.replace('admin_orders_status_', ''); await answer(); const orders = await getOrdersByStatus(status, kv, 15); if (!orders.length) { await edit(`📦 سفارشی با وضعیت «${statusLabel(status)}» یافت نشد.`, { inline_keyboard: [[{ text: '🔙 بازگشت', callback_data: 'admin_orders' }]] }); return; } await edit(`📦 *سفارش‌های ${statusLabel(status)} (${orders.length} عدد):*`, myOrdersKeyboard(orders)); return; }

  if (data === 'admin_prices') { await answer(); const prices = await getPrices(kv); const p = prices.premium; const s = prices.stars; await edit(`💰 *قیمت‌گذاری*\n\n💎 *پریمیوم:*\n🥉 ۱ ماهه: ${formatPrice(p['1month']?.price)} تومان\n🥈 ۳ ماهه: ${formatPrice(p['3month']?.price)} تومان\n🥇 ۶ ماهه: ${formatPrice(p['6month']?.price)} تومان\n👑 ۱ ساله: ${formatPrice(p['12month']?.price)} تومان\n\n⭐ *استارز:*\n50: ${formatPrice(s['50']?.price)} | 100: ${formatPrice(s['100']?.price)}\n250: ${formatPrice(s['250']?.price)} | 500: ${formatPrice(s['500']?.price)}\n1000: ${formatPrice(s['1000']?.price)} تومان`, adminPricesKeyboard()); return; }

  if (data === 'admin_price_premium') { await answer(); await edit('💎 *قیمت پریمیوم*\n\nکدام بسته را می‌خواهید تنظیم کنید؟', adminPremiumPriceKeyboard()); return; }

  if (data === 'admin_price_stars') { await answer(); await edit('⭐ *قیمت استارز*\n\nکدام بسته را می‌خواهید تنظیم کنید؟', adminStarsPriceKeyboard()); return; }

  if (data.startsWith('set_price_')) {
    const parts = data.replace('set_price_', '').split('_');
    const type = parts[0]; const key = parts.slice(1).join('_');
    await answer();
    await setState(userId, STATES.ADMIN_SET_PRICE, { type, key }, kv);
    await edit(`💰 *تنظیم قیمت*\n\nنوع: ${type} | کلید: ${key}\n\nقیمت جدید را به تومان وارد کنید:\n_(مثال: 150000)_`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: `admin_price_${type}` }]] }); return;
  }

  if (data === 'admin_settings') { await answer(); const settings = await getSettings(kv); await edit(`⚙️ *تنظیمات ربات*\n\n💳 اطلاعات پرداخت: ${settings.paymentInfo ? '✅ تنظیم شده' : '❌ تنظیم نشده'}\n📣 کانال: ${settings.channelId || '---'}\n💬 پشتیبانی: ${settings.supportUsername ? '@' + settings.supportUsername : '---'}\n🗂 گروه لاگ: ${settings.groupId || '---'}\n🔛 وضعیت ربات: ${settings.botStatus !== false ? '✅ فعال' : '❌ غیرفعال'}`, adminSettingsKeyboard()); return; }

  if (data === 'admin_set_payment') { await answer(); await setState(userId, STATES.ADMIN_SET_PAYMENT, {}, kv); const settings = await getSettings(kv); await edit(`💳 *اطلاعات پرداخت*\n\nمتن فعلی:\n${settings.paymentInfo || '---'}\n\nمتن جدید را ارسال کنید:`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'admin_settings' }]] }); return; }

  if (data === 'admin_set_channel') { await answer(); await setState(userId, STATES.ADMIN_SET_CHANNEL, {}, kv); await edit('📣 *تنظیم کانال*\n\nیوزرنیم یا آیدی کانال را وارد کنید:', { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'admin_settings' }]] }); return; }

  if (data === 'admin_set_support') { await answer(); await setState(userId, STATES.ADMIN_SET_SUPPORT, {}, kv); await edit('💬 *تنظیم پشتیبانی*\n\nیوزرنیم پشتیبانی را وارد کنید (بدون @):', { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'admin_settings' }]] }); return; }

  if (data === 'admin_set_rules') { await answer(); await setState(userId, STATES.ADMIN_SET_RULES, {}, kv); await edit('📝 *قوانین فروشگاه*\n\nمتن قوانین را ارسال کنید:', { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'admin_settings' }]] }); return; }

  if (data === 'admin_toggle_bot') { await answer(); const settings = await getSettings(kv); settings.botStatus = !settings.botStatus; await saveSettings(settings, kv); await edit(`🔛 وضعیت ربات تغییر کرد: ${settings.botStatus ? '✅ فعال' : '❌ غیرفعال'}`, adminSettingsKeyboard()); return; }

  if (data === 'admin_setup_group') { await answer(); const settings = await getSettings(kv); await setState(userId, STATES.ADMIN_SETUP_GROUP, {}, kv); await edit(`🗂 *راه‌اندازی گروه لاگ*\n\nگروه فعلی: ${settings.groupId ? `\`${settings.groupId}\`` : 'تنظیم نشده'}\n\nآیدی عددی گروه را ارسال کنید (با -100 شروع می‌شه):`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'admin_settings' }]] }); return; }

  if (data.startsWith('setup_topic_')) {
    const topicKey = data.replace('setup_topic_', '');
    await answer();
    const settings = await getSettings(kv);
    if (!settings.groupId) { await answer('⚠️ ابتدا آیدی گروه را تنظیم کنید', true); return; }
    const topicNames = { new_orders: '📦 سفارش‌های جدید', paid_orders: '💰 پرداخت‌شده‌ها', done_orders: '✅ تحویل‌شده‌ها', cancelled: '❌ لغوشده‌ها', reports: '📊 گزارش‌ها', support: '💬 پشتیبانی' };
    const topicColors = { new_orders: 0x6FB9F0, paid_orders: 0xFFD67E, done_orders: 0xCBF0F8, cancelled: 0xFF93B2, reports: 0xFB6F5F, support: 0xB0D9FF };
    const result = await createForumTopic(settings.groupId, topicNames[topicKey] || topicKey, topicColors[topicKey] || 0x6FB9F0);
    if (result.ok) { if (!settings.topics) settings.topics = {}; settings.topics[topicKey] = result.result.message_thread_id; await saveSettings(settings, kv); await edit(`✅ تاپیک «${topicNames[topicKey]}» ساخته شد!\n\nبقیه تاپیک‌ها را هم بسازید:`, setupGroupKeyboard(settings)); }
    else await edit(`❌ خطا در ساخت تاپیک: ${result.description || 'خطای ناشناخته'}\n\nمطمئن شوید ربات ادمین گروه است و Topics فعال باشد.`, setupGroupKeyboard(settings));
    return;
  }

  if (data.startsWith('admin_confirm_pay_')) {
    const orderId = data.replace('admin_confirm_pay_', '');
    await answer();
    const order = await getOrder(orderId, kv);
    if (!order) { await answer('❌ سفارش یافت نشد', true); return; }
    await updateOrder(orderId, { status: 'processing' }, kv);
    await sendMessage(order.userId, `✅ *پرداخت شما تایید شد!*\n\n🆔 سفارش: \`${orderId}\`\n⚙️ سفارش در حال پردازش است...`).catch(() => null);
    const user = await getUser(order.userId, kv);
    await logStatusChange(order, user, 'processing', kv);
    await edit(`✅ پرداخت تایید شد.\n\n🆔 \`${orderId}\`\nوضعیت: ⚙️ در حال پردازش`, { inline_keyboard: [[{ text: '✅ تحویل دادم', callback_data: `set_status_${orderId}_done` }], [{ text: '📋 جزئیات', callback_data: `order_detail_${orderId}` }]] }); return;
  }

  if (data.startsWith('admin_reject_pay_')) {
    const orderId = data.replace('admin_reject_pay_', '');
    await answer();
    await updateOrder(orderId, { status: 'pending' }, kv);
    const order = await getOrder(orderId, kv);
    await sendMessage(order.userId, `⚠️ *رسید پرداخت تایید نشد*\n\n🆔 سفارش: \`${orderId}\`\n\nلطفاً رسید صحیح را ارسال کنید یا با پشتیبانی تماس بگیرید.`, { reply_markup: { inline_keyboard: [[{ text: '📤 ارسال رسید جدید', callback_data: `upload_receipt_${orderId}` }]] } }).catch(() => null);
    await edit(`⚠️ رسید رد شد. کاربر اطلاع داده شد.`, { inline_keyboard: [[{ text: '📋 جزئیات', callback_data: `order_detail_${orderId}` }]] }); return;
  }

  if (data.startsWith('admin_change_status_')) { const orderId = data.replace('admin_change_status_', ''); await answer(); await edit(`⚙️ *تغییر وضعیت سفارش*\n\`${orderId}\`\n\nوضعیت جدید را انتخاب کنید:`, statusChangeKeyboard(orderId)); return; }

  if (data.startsWith('set_status_')) {
    const parts = data.replace('set_status_', '').split('_');
    const status = parts[parts.length - 1];
    const orderId = parts.slice(0, -1).join('_');
    await answer();
    const order = await getOrder(orderId, kv);
    if (!order) { await answer('❌ سفارش یافت نشد', true); return; }
    await updateOrder(orderId, { status }, kv);
    const statusMessages = { paid: '💰 پرداخت شما تایید شد! سفارش در حال پردازش...', processing: '⚙️ سفارش شما در حال پردازش است.', done: '✅ سفارش شما با موفقیت تحویل داده شد! ممنون از خریدتان 🙏', cancelled: '❌ سفارش شما لغو شد.', pending: '⏳ سفارش به انتظار پرداخت برگشت.' };
    await sendMessage(order.userId, `${statusMessages[status]}\n\n🆔 سفارش: \`${orderId}\``, { reply_markup: mainMenuKeyboard() }).catch(() => null);
    const user = await getUser(order.userId, kv);
    await logStatusChange(order, user, status, kv);
    await edit(`✅ وضعیت سفارش \`${orderId}\` به «${statusLabel(status)}» تغییر کرد.`, { inline_keyboard: [[{ text: '📋 جزئیات', callback_data: `order_detail_${orderId}` }]] }); return;
  }

  if (data.startsWith('admin_note_')) { const orderId = data.replace('admin_note_', ''); await answer(); await setState(userId, STATES.ADMIN_ORDER_NOTE, { orderId }, kv); await edit(`📝 *افزودن یادداشت*\n\nسفارش: \`${orderId}\`\n\nمتن یادداشت را ارسال کنید:`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: `order_detail_${orderId}` }]] }); return; }

  if (data.startsWith('admin_cancel_')) { const orderId = data.replace('admin_cancel_', ''); await answer(); const order = await getOrder(orderId, kv); await updateOrder(orderId, { status: 'cancelled' }, kv); if (order) await sendMessage(order.userId, `❌ سفارش \`${orderId}\` توسط ادمین لغو شد.`).catch(() => null); await edit(`❌ سفارش \`${orderId}\` لغو شد.`, { inline_keyboard: [[{ text: '🔙 بازگشت', callback_data: 'admin_panel' }]] }); return; }

  if (data.startsWith('admin_msg_user_')) { const orderId = data.replace('admin_msg_user_', ''); const order = await getOrder(orderId, kv); if (!order) { await answer('❌ سفارش یافت نشد', true); return; } await answer(); await setState(userId, STATES.ADMIN_REPLY_USER, { targetUserId: order.userId }, kv); await edit(`💬 *ارسال پیام به کاربر*\n\nپیام یا مدیا مورد نظر را ارسال کنید:`, { inline_keyboard: [[{ text: '❌ انصراف', callback_data: `order_detail_${orderId}` }]] }); return; }

  if (data === 'admin_broadcast') { await answer(); await setState(userId, STATES.ADMIN_BROADCAST, {}, kv); await edit('📣 *ارسال همگانی*\n\nپیام، تصویر یا ویدیو مورد نظر را ارسال کنید تا برای همه کاربران فرستاده شود:', { inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'admin_panel' }]] }); return; }

  if (data === 'admin_users') { await answer(); const userIds = await getAllUserIds(kv); await edit(`👥 *مدیریت کاربران*\n\n👤 تعداد کل کاربران: ${userIds.length}`, { inline_keyboard: [[{ text: '📣 ارسال همگانی', callback_data: 'admin_broadcast' }], [{ text: '🔙 بازگشت', callback_data: 'admin_panel' }]] }); return; }

  await answer('⚠️ دستور نامشخص', true);
}

// ==================== MAIN WORKER ====================

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') {
      return new Response('Telegram Premium & Stars Shop Bot is Running! 🚀', { status: 200 });
    }
    try {
      const update = await request.json();
      ctx.waitUntil((async () => {
        try {
          if (update.message) await handleMessage(update.message, env.KV);
          else if (update.callback_query) await handleCallback(update.callback_query, env.KV);
          else if (update.my_chat_member) {
            const member = update.my_chat_member;
            if (member.new_chat_member?.status === 'administrator' || member.new_chat_member?.status === 'member') {
              for (const adminId of getAdminIds()) {
                await sendMessage(adminId, `✅ ربات به گروه/کانال اضافه شد:\n📌 نام: ${member.chat.title}\n🆔 آیدی: \`${member.chat.id}\`\n\nبرای راه‌اندازی لاگ گروه، این آیدی را در تنظیمات وارد کنید.`);
              }
            }
          }
        } catch (err) { console.error('Handler error:', err); }
      })());
      return new Response('OK', { status: 200 });
    } catch (err) {
      console.error('Worker error:', err);
      return new Response('OK', { status: 200 });
    }
  }
};