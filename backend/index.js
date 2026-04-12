const path = require('path');
require('dotenv').config({ path: path.join(__dirname, 'devbox.env') });
const express = require('express');
const http = require('http');
const mongoose = require('mongoose');
const os = require('os');
const { Server } = require('socket.io');
const cors = require('cors');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { createClient } = require('redis');
const { createAdapter } = require('@socket.io/redis-adapter');

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseOrigins = (origins) => {
  if (!origins || origins.trim() === '*') return '*';
  return origins.split(',').map((item) => item.trim()).filter(Boolean);
};

const INSTANCE_ID = process.env.INSTANCE_ID || `${os.hostname()}-${process.pid}`;
const SOCKET_IO_CORS_ORIGIN = process.env.SOCKET_IO_CORS_ORIGIN || '*';
const SOCKET_PING_INTERVAL_MS = parsePositiveInt(process.env.SOCKET_PING_INTERVAL_MS, 25000);
const SOCKET_PING_TIMEOUT_MS = parsePositiveInt(process.env.SOCKET_PING_TIMEOUT_MS, 20000);
const SOCKET_MAX_HTTP_BUFFER_BYTES = parsePositiveInt(process.env.SOCKET_MAX_HTTP_BUFFER_BYTES, 1_000_000);
const API_JSON_LIMIT = process.env.API_JSON_LIMIT || '512kb';
const MONGO_MAX_POOL_SIZE = parsePositiveInt(process.env.MONGO_MAX_POOL_SIZE, 100);
const MONGO_MIN_POOL_SIZE = parsePositiveInt(process.env.MONGO_MIN_POOL_SIZE, 10);
const MONGO_SERVER_SELECTION_TIMEOUT_MS = parsePositiveInt(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS, 5000);
const SHAKE_MAX_PER_SECOND = parsePositiveInt(process.env.SHAKE_MAX_PER_SECOND, 18);
const SHAKE_FLUSH_INTERVAL_MS = parsePositiveInt(process.env.SHAKE_FLUSH_INTERVAL_MS, 100);
const LEADERBOARD_BROADCAST_MS = parsePositiveInt(process.env.LEADERBOARD_BROADCAST_MS, 350);
const STATS_BROADCAST_MS = parsePositiveInt(process.env.STATS_BROADCAST_MS, 2000);
const LEADERBOARD_TOP_N = parsePositiveInt(process.env.LEADERBOARD_TOP_N, 100);
const GAME_ACTIVE_CACHE_MS = parsePositiveInt(process.env.GAME_ACTIVE_CACHE_MS, 1000);
const AUTH_API_WINDOW_MS = parsePositiveInt(process.env.AUTH_API_WINDOW_MS, 60_000);
const AUTH_API_MAX_REQ = parsePositiveInt(process.env.AUTH_API_MAX_REQ, 60);
const CONTROL_API_WINDOW_MS = parsePositiveInt(process.env.CONTROL_API_WINDOW_MS, 60_000);
const CONTROL_API_MAX_REQ = parsePositiveInt(process.env.CONTROL_API_MAX_REQ, 30);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  allowEIO3: true,
  transports: ['websocket', 'polling'],
  pingInterval: SOCKET_PING_INTERVAL_MS,
  pingTimeout: SOCKET_PING_TIMEOUT_MS,
  maxHttpBufferSize: SOCKET_MAX_HTTP_BUFFER_BYTES,
  cors: {
    origin: parseOrigins(SOCKET_IO_CORS_ORIGIN),
    methods: ['GET', 'POST']
  }
});
io.engine.on('connection_error', (err) => {
  console.error('Socket.IO engine connection_error:', err.code, err.message, err.context || '');
});

app.use(cors());
app.use(express.json({ limit: API_JSON_LIMIT }));
app.use(express.static(path.join(__dirname, 'public'))); // Serve big screen web page
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.get('/healthz', (req, res) => {
  const mongoReady = mongoose.connection.readyState === 1;
  const redisReady = !!(pubClient?.isReady && subClient?.isReady && redisClient?.isReady);
  res.status(mongoReady && redisReady ? 200 : 503).json({
    ok: mongoReady && redisReady,
    instanceId: INSTANCE_ID,
    mongoReady,
    redisReady
  });
});

// 1. MongoDB connection (Persistent Layer)
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/shake_event';
mongoose.connect(MONGO_URI, {
  maxPoolSize: MONGO_MAX_POOL_SIZE,
  minPoolSize: MONGO_MIN_POOL_SIZE,
  serverSelectionTimeoutMS: MONGO_SERVER_SELECTION_TIMEOUT_MS
})
  .then(() => console.log('MongoDB connected'))
  .catch(err => console.error('MongoDB connection error:', err));

const UserSchema = new mongoose.Schema({
  openid: String,
  nickname: String,
  avatarUrl: String,
  score: { type: Number, default: 0 }
});
const User = mongoose.model('User', UserSchema);
const TokenVaultSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  encryptedToken: { type: String, required: true }
}, { timestamps: true });
const TokenVault = mongoose.model('TokenVault', TokenVaultSchema);

// 2. Redis connection (High Concurrency Cache & Pub/Sub)
const REDIS_URI = process.env.REDIS_URI || 'redis://localhost:6379';
const REDIS_PASSWORD = process.env.REDIS_PASSWORD || '';
const redisClientOptions = {
  url: REDIS_URI,
  socket: {
    keepAlive: true,
    reconnectStrategy: (retries) => Math.min(1000 + retries * 100, 5000)
  },
  password: REDIS_PASSWORD
};
const pubClient = createClient(redisClientOptions);
const subClient = pubClient.duplicate();
const redisClient = pubClient.duplicate(); // For general data ops

Promise.all([pubClient.connect(), subClient.connect(), redisClient.connect()])
  .then(() => {
    io.adapter(createAdapter(pubClient, subClient));
    console.log('Redis connected and Socket.IO Adapter configured');
  })
  .catch(err => console.error('Redis connection error:', err));

// WeChat Login settings
const APP_ID = process.env.WX_APP_ID;
const APP_SECRET = process.env.WX_APP_SECRET;
const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_UNLOCK_PASSWORD = process.env.TOKEN_UNLOCK_PASSWORD || 'lcdx20260420';
const missingRequiredEnv = ['WX_APP_ID', 'WX_APP_SECRET', 'JWT_SECRET', 'REDIS_URI', 'REDIS_PASSWORD', 'MONGO_URI'].filter((key) => !process.env[key]);
if (missingRequiredEnv.length > 0) {
  console.error(`Missing required env: ${missingRequiredEnv.join(', ')}`);
}

const createFixedWindowLimiter = ({ max, windowMs }) => {
  const bucket = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() || req.ip || 'unknown';
    const current = bucket.get(ip);
    if (!current || now >= current.expiresAt) {
      bucket.set(ip, { count: 1, expiresAt: now + windowMs });
      return next();
    }
    if (current.count >= max) {
      return res.status(429).json({ error: 'Too many requests, please retry later' });
    }
    current.count += 1;
    return next();
  };
};
const authApiLimiter = createFixedWindowLimiter({
  max: AUTH_API_MAX_REQ,
  windowMs: AUTH_API_WINDOW_MS
});
const controlApiLimiter = createFixedWindowLimiter({
  max: CONTROL_API_MAX_REQ,
  windowMs: CONTROL_API_WINDOW_MS
});

const extractToken = (rawAuth = '') => {
  if (typeof rawAuth !== 'string') return '';
  const token = rawAuth.startsWith('Bearer ') ? rawAuth.slice(7) : rawAuth;
  return token.trim();
};

const verifyJwt = (token) => {
  if (!token || !JWT_SECRET) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return null;
  }
};

const getVaultKey = () => {
  return crypto.scryptSync(`${JWT_SECRET || 'shake-default'}:${TOKEN_UNLOCK_PASSWORD}`, 'token-vault', 32);
};

const encryptVaultToken = (token) => {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
};

const decryptVaultToken = (payload) => {
  const [ivHex, encryptedHex] = typeof payload === 'string' ? payload.split(':') : [];
  if (!ivHex || !encryptedHex) return '';
  const iv = Buffer.from(ivHex, 'hex');
  const encrypted = Buffer.from(encryptedHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', getVaultKey(), iv);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
};

const getSocketAuthUser = (socket) => {
  const token = extractToken(
    socket.handshake?.auth?.token
    || socket.handshake?.query?.token
  );
  const payload = verifyJwt(token);
  if (!payload || !payload.userId) {
    return null;
  }
  return {
    userId: payload.userId.toString(),
    nickname: `User_${payload.userId.toString().slice(-4)}`,
    avatarUrl: ''
  };
};

// --- API Routes ---

// WeChat One-Click Login
app.post('/api/login', authApiLimiter, async (req, res) => {
  const { code, userInfo } = req.body;
  if (!code) return res.status(400).json({ error: 'Code is required' });
  if (!APP_ID || !APP_SECRET || !JWT_SECRET || !REDIS_PASSWORD) {
    return res.status(500).json({ error: 'Server env is not configured' });
  }

  try {
    const wxResponse = await axios.get(`https://api.weixin.qq.com/sns/jscode2session`, {
      params: {
        appid: APP_ID,
        secret: APP_SECRET,
        js_code: code,
        grant_type: 'authorization_code'
      }
    });

    const { openid } = wxResponse.data;
    if (!openid) return res.status(400).json({ error: 'Failed to get openid from WeChat' });

    let user = await User.findOne({ openid });
    
    // 如果用户不存在，则创建新用户
    if (!user) {
      user = new User({
        openid,
        nickname: userInfo?.nickName || 'User_' + Math.floor(Math.random() * 10000),
        avatarUrl: userInfo?.avatarUrl || ''
      });
    } else {
      // 如果用户已存在且前端传来了新的 userInfo，则更新信息
      let isUpdated = false;
      if (userInfo?.nickName && user.nickname !== userInfo.nickName) {
        user.nickname = userInfo.nickName;
        isUpdated = true;
      }
      if (userInfo?.avatarUrl && user.avatarUrl !== userInfo.avatarUrl) {
        user.avatarUrl = userInfo.avatarUrl;
        isUpdated = true;
      }
      // 如果用户信息有变动，或者强制更新，可以在这里处理
    }
    
    // 保存/更新用户信息到 MongoDB
    await user.save();

    // 同步更新 Redis 缓存中的玩家信息，确保大屏幕能立刻显示最新头像和昵称
    await redisClient.hSet('shake:players', user._id.toString(), JSON.stringify({
      userId: user._id.toString(),
      nickname: user.nickname,
      avatarUrl: user.avatarUrl
    }));

    const token = jwt.sign({ userId: user._id, openid }, JWT_SECRET, { expiresIn: '7d' });
    const userId = user._id.toString();
    const encryptedToken = encryptVaultToken(token);
    await TokenVault.findOneAndUpdate(
      { userId },
      { userId, encryptedToken },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ token, user });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/token-vault/save', authApiLimiter, async (req, res) => {
  const token = extractToken(req.body?.token || '');
  const payload = verifyJwt(token);
  if (!payload || !payload.userId) {
    return res.status(401).json({ error: 'Invalid token' });
  }
  try {
    const userId = payload.userId.toString();
    const encryptedToken = encryptVaultToken(token);
    await TokenVault.findOneAndUpdate(
      { userId },
      { userId, encryptedToken },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ message: 'Token stored', userId });
  } catch (error) {
    console.error('Token vault save error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/token-vault/unlock', authApiLimiter, async (req, res) => {
  const { password, userId } = req.body || {};
  const inputPassword = typeof password === 'string' ? password.trim() : '';
  if (inputPassword !== TOKEN_UNLOCK_PASSWORD) {
    return res.status(401).json({ error: 'Invalid password' });
  }
  try {
    const query = userId ? { userId: String(userId) } : {};
    const vault = userId
      ? await TokenVault.findOne(query)
      : await TokenVault.findOne(query).sort({ updatedAt: -1 });
    if (!vault) {
      return res.status(404).json({ error: 'No token found' });
    }
    const token = decryptVaultToken(vault.encryptedToken);
    if (!token) {
      return res.status(500).json({ error: 'Decrypt failed' });
    }
    res.json({
      token,
      userId: vault.userId,
      updatedAt: vault.updatedAt
    });
  } catch (error) {
    console.error('Token vault unlock error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/token-vault', (req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Token Vault</title>
  <style>
    body{font-family:Arial,sans-serif;background:#f4f6fb;padding:24px}
    .card{max-width:720px;margin:0 auto;background:#fff;border-radius:12px;padding:20px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
    input,button,textarea{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #d9deea;margin-top:10px}
    button{background:#1677ff;color:#fff;border:none;cursor:pointer}
    button:disabled{background:#9aa7bd;cursor:not-allowed}
    textarea{min-height:120px}
    .hint{color:#6b7280;font-size:13px;margin-top:10px}
  </style>
</head>
<body>
  <div class="card">
    <h2>令牌保险箱</h2>
    <input id="password" type="password" placeholder="输入解锁密码" />
    <input id="userId" type="text" placeholder="可选：指定 userId，不填则取最新" />
    <button id="unlockBtn">解锁查看</button>
    <button id="openScreenBtn" disabled>进入大屏页面</button>
    <textarea id="tokenResult" readonly placeholder="解锁后会显示 Token"></textarea>
    <div class="hint">地址：/token-vault</div>
  </div>
  <script>
    const btn = document.getElementById('unlockBtn');
    const openScreenBtn = document.getElementById('openScreenBtn');
    const passwordEl = document.getElementById('password');
    const userIdEl = document.getElementById('userId');
    const resultEl = document.getElementById('tokenResult');
    let unlockedToken = '';
    btn.onclick = async () => {
      resultEl.value = '解锁中...';
      openScreenBtn.disabled = true;
      unlockedToken = '';
      try {
        const response = await fetch('/api/token-vault/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            password: passwordEl.value,
            userId: userIdEl.value || undefined
          })
        });
        const data = await response.json();
        if (!response.ok) {
          resultEl.value = data.error || '解锁失败';
          return;
        }
        unlockedToken = data.token || '';
        resultEl.value = unlockedToken;
        openScreenBtn.disabled = !unlockedToken;
      } catch (err) {
        resultEl.value = '请求失败';
      }
    };
    openScreenBtn.onclick = () => {
      if (!unlockedToken) return;
      const targetUrl = '/?token=' + encodeURIComponent(unlockedToken);
      window.location.href = targetUrl;
    };
  </script>
</body>
</html>`);
});

// Control endpoints for the host
let gameActiveCache = 'false';
let gameActiveCacheAt = 0;
const shakeBuffer = new Map();
const shakeRateGuard = new Map();
let flushingShakeBuffer = false;

const allowShake = (userId) => {
  const nowSec = Math.floor(Date.now() / 1000);
  const current = shakeRateGuard.get(userId);
  if (!current || current.second !== nowSec) {
    shakeRateGuard.set(userId, { second: nowSec, count: 1 });
    return true;
  }
  if (current.count >= SHAKE_MAX_PER_SECOND) {
    return false;
  }
  current.count += 1;
  return true;
};

const enqueueShake = (userId, amount = 1) => {
  shakeBuffer.set(userId, (shakeBuffer.get(userId) || 0) + amount);
};

const flushShakeBuffer = async () => {
  if (flushingShakeBuffer || shakeBuffer.size === 0) return;
  flushingShakeBuffer = true;
  const entries = Array.from(shakeBuffer.entries());
  shakeBuffer.clear();
  try {
    const pipeline = redisClient.multi();
    for (const [userId, amount] of entries) {
      pipeline.zIncrBy('shake:leaderboard', amount, userId);
    }
    await pipeline.exec();
  } catch (error) {
    for (const [userId, amount] of entries) {
      enqueueShake(userId, amount);
    }
  } finally {
    flushingShakeBuffer = false;
  }
};

const isGameActive = async () => {
  const now = Date.now();
  if ((now - gameActiveCacheAt) <= GAME_ACTIVE_CACHE_MS) {
    return gameActiveCache === 'true';
  }
  gameActiveCacheAt = now;
  try {
    const active = await redisClient.get('shake:active');
    gameActiveCache = active === 'true' ? 'true' : 'false';
  } catch (error) {
    // Keep last known status on transient Redis failures
  }
  return gameActiveCache === 'true';
};

setInterval(() => {
  flushShakeBuffer().catch(() => {});
}, SHAKE_FLUSH_INTERVAL_MS).unref();

setInterval(() => {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [userId, state] of shakeRateGuard.entries()) {
    if (nowSec - state.second > 5) {
      shakeRateGuard.delete(userId);
    }
  }
}, 30_000).unref();

app.post('/api/control/start', controlApiLimiter, async (req, res) => {
  const payload = verifyJwt(extractToken(req.headers.authorization));
  if (!payload || !payload.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const { duration } = req.body;
  const dur = duration || 30;
  const endTime = Date.now() + (dur * 1000);
  
  // Set Game State in Redis
  await redisClient.set('shake:active', 'true');
  await redisClient.set('shake:duration', dur.toString());
  await redisClient.set('shake:endTime', endTime.toString());
  await redisClient.del('shake:leaderboard'); // Reset scores
  gameActiveCache = 'true';
  gameActiveCacheAt = Date.now();

  io.emit('game_started', { duration: dur, endTime });
  res.json({ message: 'Game started', duration: dur, endTime });

  // Auto-stop game after duration
  setTimeout(async () => {
    const active = await redisClient.get('shake:active');
    if (active === 'true') {
      await redisClient.set('shake:active', 'false');
      gameActiveCache = 'false';
      gameActiveCacheAt = Date.now();
      await flushShakeBuffer();
      io.emit('game_ended', { message: 'Time is up!' });
      
      const rankings = await getTopPlayers(100);
      io.emit('final_rankings', rankings);
    }
  }, dur * 1000);
});

app.post('/api/control/stop', controlApiLimiter, async (req, res) => {
  const payload = verifyJwt(extractToken(req.headers.authorization));
  if (!payload || !payload.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  await redisClient.set('shake:active', 'false');
  gameActiveCache = 'false';
  gameActiveCacheAt = Date.now();
  await flushShakeBuffer();
  io.emit('game_ended', { message: 'Game stopped manually' });
  
  const rankings = await getTopPlayers(100);
  io.emit('final_rankings', rankings);
  res.json({ message: 'Game stopped' });
});

// Helper: Get Top Players from Redis
async function getTopPlayers(limit = 100) {
  try {
    // Get top userIds and scores from ZSET
    const result = await redisClient.zRangeWithScores('shake:leaderboard', 0, limit - 1, { REV: true });
    if (!result || result.length === 0) return [];

    const userIds = result.map(r => r.value);
    // Get user details from HASH
    const usersInfo = await redisClient.hmGet('shake:players', userIds);

    return result.map((r, index) => {
      let info = {};
      try { info = JSON.parse(usersInfo[index] || '{}'); } catch(e) {}
      return {
        userId: r.value,
        score: r.score,
        nickname: info.nickname || 'Unknown',
        avatarUrl: info.avatarUrl || ''
      };
    });
  } catch (err) {
    console.error('getTopPlayers error:', err);
    return [];
  }
}

// --- High Concurrency Broadcast Loops ---

// Broadcast Leaderboard in a configurable interval for balanced CPU and UX.
setInterval(async () => {
  try {
    if (await isGameActive()) {
      const topPlayers = await getTopPlayers(LEADERBOARD_TOP_N);
      // local.emit only sends to sockets connected to this specific Node.js instance
      // This prevents a network storm across the cluster
      io.local.emit('score_update', topPlayers);
    }
  } catch (err) {
    // Ignore transient errors
  }
}, LEADERBOARD_BROADCAST_MS);

// Broadcast Total Online Players every 2 seconds
setInterval(async () => {
  try {
    const playersCount = await redisClient.hLen('shake:players');
    io.local.emit('stats_update', { playersCount });
  } catch (err) {}
}, STATS_BROADCAST_MS);

// --- WebSocket Events ---

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('join_game', async (userData) => {
    const authUser = getSocketAuthUser(socket);
    if (!authUser || !authUser.userId) {
      socket.emit('auth_error', { message: 'Unauthorized' });
      setTimeout(() => socket.disconnect(true), 50);
      return;
    }
    socket.userId = authUser.userId;
    const nickname = typeof userData?.nickname === 'string' && userData.nickname.trim()
      ? userData.nickname.trim().slice(0, 30)
      : authUser.nickname;
    const avatarUrl = typeof userData?.avatarUrl === 'string' ? userData.avatarUrl : authUser.avatarUrl;
    await redisClient.hSet('shake:players', socket.userId, JSON.stringify({
      userId: socket.userId,
      nickname,
      avatarUrl
    }));
  });

  socket.on('shake', () => {
    if (!socket.userId) return;
    if (!allowShake(socket.userId)) return;
    enqueueShake(socket.userId, 1);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    // We intentionally don't delete from 'shake:players' here so their score remains on the board
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT} (${INSTANCE_ID})`);
});

const gracefulShutdown = async () => {
  try {
    await flushShakeBuffer();
  } catch (error) {
    // Ignore shutdown flush failures
  }
  await Promise.allSettled([
    pubClient.quit(),
    subClient.quit(),
    redisClient.quit(),
    mongoose.disconnect()
  ]);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
};

process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);
