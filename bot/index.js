import TelegramBot from 'node-telegram-bot-api';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const BACKEND_API_URL = process.env.BACKEND_API_URL || 'http://localhost:5000';
const ADMIN_USER_IDS = (process.env.ADMIN_USER_IDS || '')
  .split(',')
  .map((value) => String(value).trim())
  .filter(Boolean);

if (!BOT_TOKEN) {
  console.error('❌ TELEGRAM_BOT_TOKEN não configurado. Verifique o arquivo .env do bot.');
  process.exit(1);
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });
const pendingProducts = new Map();

function isAdmin(chatId) {
  if (ADMIN_USER_IDS.length === 0) {
    return true;
  }

  return ADMIN_USER_IDS.includes(String(chatId));
}

function normalizeNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

async function createProductInBackend(productData) {
  const response = await axios.post(`${BACKEND_API_URL}/api/admin/products`, productData, {
    timeout: 15000,
    headers: { 'Content-Type': 'application/json' }
  });

  if (response.status >= 400) {
    throw new Error(response.data?.error || 'Erro ao criar produto no backend');
  }

  return response.data;
}

function askForField(chatId, field, instruction) {
  const state = pendingProducts.get(chatId) || {};
  pendingProducts.set(chatId, { ...state, step: field });
  bot.sendMessage(chatId, instruction);
}

bot.onText(/^\/start$/, (msg) => {
  const chatId = msg.chat.id;

  if (!isAdmin(chatId)) {
    bot.sendMessage(chatId, '❌ Você não tem autorização para usar este bot.');
    return;
  }

  bot.sendMessage(
    chatId,
    '🤖 Bot de produtos ativado.\n\nComandos:\n/start - ativar\n/help - ajuda\n/addproduto - criar produto\n\nUse o comando /addproduto para cadastrar um item na loja.'
  );
});

bot.onText(/^\/help$/, (msg) => {
  const chatId = msg.chat.id;

  if (!isAdmin(chatId)) {
    bot.sendMessage(chatId, '❌ Você não tem autorização para usar este bot.');
    return;
  }

  bot.sendMessage(
    chatId,
    '📦 Como criar um produto:\n\n1. Digite /addproduto\n2. Envie o nome\n3. Envie a descrição\n4. Envie o preço\n5. Envie a categoria\n6. Envie a URL da imagem\n7. Envie o estoque\n\nO produto será enviado automaticamente para o backend da loja.'
  );
});

bot.onText(/^\/addproduto$/, (msg) => {
  const chatId = msg.chat.id;

  if (!isAdmin(chatId)) {
    bot.sendMessage(chatId, '❌ Você não tem autorização para usar este bot.');
    return;
  }

  pendingProducts.set(chatId, {
    step: 'name',
    payload: {}
  });

  bot.sendMessage(chatId, '📦 Vamos criar um produto. Primeiro, me envie o nome do item:');
});

bot.on('message', async (msg) => {
  if (!msg.text || msg.text.startsWith('/')) {
    return;
  }

  const chatId = msg.chat.id;
  const state = pendingProducts.get(chatId);

  if (!state) {
    return;
  }

  const text = msg.text.trim();

  try {
    if (state.step === 'name') {
      if (!text) {
        bot.sendMessage(chatId, '⚠️ Nome inválido. Envie um nome válido.');
        return;
      }

      state.payload.name = text;
      askForField(chatId, 'description', '📝 Agora envie a descrição do produto:');
      return;
    }

    if (state.step === 'description') {
      if (!text) {
        bot.sendMessage(chatId, '⚠️ Descrição inválida. Tente novamente.');
        return;
      }

      state.payload.description = text;
      askForField(chatId, 'price', '💰 Agora envie o preço do produto (ex.: 199.90):');
      return;
    }

    if (state.step === 'price') {
      const price = Number(text.replace(',', '.'));
      if (!Number.isFinite(price) || price <= 0) {
        bot.sendMessage(chatId, '⚠️ Preço inválido. Envie um valor numérico maior que zero.');
        return;
      }

      state.payload.price = price;
      askForField(chatId, 'category', '🏷️ Agora envie a categoria (ex.: eletronicos, acessórios, casa):');
      return;
    }

    if (state.step === 'category') {
      state.payload.category = text || 'eletronicos';
      askForField(chatId, 'image_url', '🖼️ Agora envie a URL da imagem ou digite "skip" para usar uma imagem padrão:');
      return;
    }

    if (state.step === 'image_url') {
      state.payload.image_url = text === 'skip' ? '' : text;
      askForField(chatId, 'stock', '📦 Agora envie a quantidade em estoque:');
      return;
    }

    if (state.step === 'stock') {
      const stock = Number(text);
      if (!Number.isFinite(stock) || stock < 0) {
        bot.sendMessage(chatId, '⚠️ Estoque inválido. Envie um número inteiro válido.');
        return;
      }

      state.payload.stock = Math.max(0, Math.floor(stock));

      const payload = {
        name: state.payload.name,
        description: state.payload.description,
        price: normalizeNumber(state.payload.price, 0),
        category: state.payload.category || 'eletronicos',
        image_url: state.payload.image_url || 'https://images.unsplash.com/photo-1524758631624-e2822e304c36?w=500',
        stock: normalizeNumber(state.payload.stock, 0)
      };

      pendingProducts.delete(chatId);

      bot.sendMessage(chatId, '⏳ Enviando produto para o backend...');

      const result = await createProductInBackend(payload);

      bot.sendMessage(
        chatId,
        `✅ Produto criado com sucesso!\n\nNome: ${result.product.name}\nPreço: R$ ${Number(result.product.price).toFixed(2)}\nCategoria: ${result.product.category}\nEstoque: ${result.product.stock}`
      );
      return;
    }
  } catch (error) {
    pendingProducts.delete(chatId);
    const message = error?.response?.data?.error || error.message || 'Erro ao criar produto';
    bot.sendMessage(chatId, `❌ ${message}`);
  }
});

bot.on('polling_error', (error) => {
  console.error('Polling error:', error.message);
});

console.log('🤖 Bot do Telegram iniciado com sucesso.');
console.log(`🔗 Backend: ${BACKEND_API_URL}`);
console.log(`🛡️ Administradores autorizados: ${ADMIN_USER_IDS.length ? ADMIN_USER_IDS.join(', ') : 'todos'}`);
