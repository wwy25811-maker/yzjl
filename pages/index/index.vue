<template>
  <view class="container">
    <!-- 首页 Tab -->
    <view v-if="currentTab === 0" class="tab-content home-page">
      <view class="header">
        <text class="title">活动中心</text>
        <text class="subtitle">欢迎来到礼堂抽奖活动</text>
      </view>
      <view class="card">
        <text class="card-title">当前活动：疯狂摇一摇</text>
        <text class="card-desc">根据摇一摇次数进行排名，赢取丰厚大奖！</text>
        <view v-if="!isLoggedIn" class="auth-form">
          <view class="profile-auth-capsule">
            <button class="avatar-chip" open-type="chooseAvatar" @chooseavatar="onChooseAvatar">
              <image v-if="hasManualAuthorizedAvatar" class="avatar-auth-preview" :src="pendingAuthorizedAvatarUrl"></image>
              <view v-else class="avatar-auth-placeholder">头像</view>
              <text>{{ hasManualAuthorizedAvatar ? '已授权头像' : '未授权头像' }}</text>
            </button>
            <input
              class="nickname-chip-input"
              type="nickname"
              maxlength="30"
              placeholder="请授权或输入昵称"
              v-model="pendingLoginUserInfo.nickName"
            />
          </view>
          <button class="login-btn capsule-btn" @click="handleLogin">微信授权登录</button>
        </view>
        <view v-else class="user-info">
          <image :src="userInfo.avatarUrl || '/static/logo.png'" class="avatar"></image>
          <text class="nickname">已登录：{{ userInfo.nickname }}</text>
        </view>
      </view>
    </view>

    <!-- 摇一摇 Tab -->
    <view v-if="currentTab === 1" class="tab-content shake-page">
      <view v-if="!isLoggedIn" class="not-logged-in">
        <text>请先在首页完成登录</text>
        <button class="login-btn" @click="currentTab = 0">去登录</button>
      </view>
      <view v-else class="shake-container">
        <!-- 上半部分：摇一摇交互 -->
        <view class="shake-interaction">
          <view class="status-box">
            <text class="status-text" :class="{ active: gameActive }">
              {{ statusText }}
            </text>
          </view>
          
          <view class="shake-circle" :class="{ shaking: isShaking }">
            <text class="shake-icon">👋</text>
          </view>
          
          <view class="score-board">
            <text class="score-label">当前摇动次数</text>
            <text class="score-number">{{ shakeCount }}</text>
            <text class="my-rank-label" v-if="gameActive || hasEnded">当前排名：第 {{ myRank }} 名</text>
          </view>
        </view>

        <!-- 下半部分：实时排行榜 -->
        <view class="inline-rank-board">
          <view class="inline-rank-header">
            <text class="inline-rank-title">🏆 实时风云榜 (TOP 100)</text>
          </view>
          <scroll-view scroll-y class="inline-rank-list">
            <view class="rank-item" v-for="(player, index) in top100Players" :key="player.userId">
              <view class="rank-num" :class="{ 'top-3': index < 3 }">{{ index + 1 }}</view>
              <image class="rank-avatar" :src="player.avatarUrl || '/static/logo.png'"></image>
              <view class="rank-info">
                <text class="rank-name">{{ player.nickname }}</text>
                <!-- 增加实时进度条 -->
                <view class="progress-bar-container">
                  <view class="progress-bar" :style="{ width: getProgressWidth(player.score) + '%' }"></view>
                </view>
              </view>
              <view class="rank-score">
                <text class="score-val">{{ player.score }}</text>
                <text class="score-unit">次</text>
              </view>
            </view>
            <view v-if="top100Players.length === 0" class="empty-rank">
              <text>暂无排名数据，快去摇一摇吧！</text>
            </view>
          </scroll-view>
        </view>
      </view>
    </view>

    <!-- 我的 Tab -->
    <view v-if="currentTab === 2" class="tab-content profile-page">
      <view class="profile-header">
        <image :src="userInfo.avatarUrl || '/static/logo.png'" class="avatar-large"></image>
        <text class="nickname-large">{{ userInfo.nickname || '未登录' }}</text>
      </view>
      <view class="stats-card">
        <view class="stat-item">
          <text class="stat-value">{{ shakeCount }}</text>
          <text class="stat-label">历史最高</text>
        </view>
        <view class="stat-item">
          <text class="stat-value">{{ bestRank }}</text>
          <text class="stat-label">最佳排名</text>
        </view>
      </view>
    </view>

    <!-- 悬浮导航栏 -->
    <floating-nav v-model:current="currentTab" />
  </view>
</template>

<script setup>
import { ref, onMounted, onUnmounted, computed } from 'vue'
import FloatingNav from '../../components/FloatingNav.vue'
import { io as createBrowserSocket } from 'socket.io-client'

// 状态管理
const currentTab = ref(0)
const isLoggedIn = ref(false)
const userInfo = ref({})
const shakeCount = ref(0)
const gameActive = ref(false)
const hasEnded = ref(false)
const timeLeft = ref(0)
const isShaking = ref(false)
const playersList = ref([])
const authToken = ref('')
const pendingLoginUserInfo = ref({
  nickName: '',
  avatarUrl: ''
})
const hasChosenAvatar = ref(false)

const getDefaultBaseUrl = () => {
  const isWeixinMiniProgram = typeof wx !== 'undefined' && typeof wx.request === 'function'
  if (isWeixinMiniProgram) {
    return 'https://evwdlnzdijmq.sealosbja.site'
  }
  const fromGlobalDevFlag = typeof __DEV__ !== 'undefined' ? __DEV__ : false
  const fromNodeEnv = typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production'
  const isDev = fromGlobalDevFlag || fromNodeEnv
  return isDev ? 'http://127.0.0.1:3000' : 'https://evwdlnzdijmq.sealosbja.site'
}

const normalizeBaseUrl = (value) => {
  if (!value || typeof value !== 'string') return ''
  return value.replace(/\/$/, '')
}

const isWeixinMiniProgram = typeof wx !== 'undefined' && typeof wx.request === 'function'
const envBaseUrl = typeof process !== 'undefined' && process.env ? process.env.VUE_APP_BASE_API : ''
const ensureMiniProgramHttps = (value) => {
  if (!isWeixinMiniProgram) return value
  return value.replace(/^http:\/\//, 'https://')
}
const getSocketBaseUrl = (value) => {
  if (!isWeixinMiniProgram) return value
  return value.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://')
}
const BACKEND_BASE_URL = ensureMiniProgramHttps(normalizeBaseUrl(envBaseUrl || getDefaultBaseUrl()))
const SOCKET_BASE_URL = getSocketBaseUrl(BACKEND_BASE_URL)
const getSocketConnectUrl = () => SOCKET_BASE_URL
const buildMiniProgramSocketUrl = (baseUrl, path, query = {}) => {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl)
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const search = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
  return `${normalizedBaseUrl}${normalizedPath}?EIO=4&transport=websocket${search ? `&${search}` : ''}`
}
const createMiniProgramSocket = (baseUrl, options = {}) => {
  const listeners = new Map()
  let connected = false
  let disconnected = false
  let socketTask = null
  let connectTimer = null
  const socketConnectApi = isWeixinMiniProgram && typeof wx !== 'undefined' && typeof wx.connectSocket === 'function'
    ? wx.connectSocket.bind(wx)
    : uni.connectSocket.bind(uni)
  const socketCloseApi = isWeixinMiniProgram && typeof wx !== 'undefined' && typeof wx.closeSocket === 'function'
    ? wx.closeSocket.bind(wx)
    : (typeof uni.closeSocket === 'function' ? uni.closeSocket.bind(uni) : null)
  const isValidSocketTask = (task) => {
    return !!task
      && typeof task.onOpen === 'function'
      && typeof task.onMessage === 'function'
      && typeof task.onError === 'function'
      && typeof task.onClose === 'function'
  }
  const closeSocketTask = () => {
    if (socketTask && typeof socketTask.close === 'function') {
      socketTask.close({})
      return
    }
    if (socketCloseApi) {
      socketCloseApi({})
    }
  }

  const emitEvent = (event, payload) => {
    const handlers = listeners.get(event) || []
    handlers.forEach((handler) => {
      handler(payload)
    })
  }
  const clearConnectTimer = () => {
    if (connectTimer) {
      clearTimeout(connectTimer)
      connectTimer = null
    }
  }
  const disconnect = () => {
    if (disconnected) return
    disconnected = true
    clearConnectTimer()
    closeSocketTask()
  }
  const sendRawMessage = (message) => {
    if (!socketTask || disconnected) return
    socketTask.send({ data: message })
  }
  const bindSocketTask = (task) => {
    if (!isValidSocketTask(task)) {
      emitEvent('connect_error', {
        message: 'invalid socket task',
        description: task
      })
      disconnect()
      return
    }
    socketTask = task
    socketTask.onOpen(() => {})
    socketTask.onMessage(({ data }) => {
      const message = typeof data === 'string' ? data : `${data || ''}`
      if (message === '2') {
        sendRawMessage('3')
        return
      }
      if (message.startsWith('0')) {
        sendRawMessage('40')
        return
      }
      if (message.startsWith('40')) {
        if (!connected) {
          connected = true
          clearConnectTimer()
          emitEvent('connect')
        }
        return
      }
      if (message.startsWith('42')) {
        try {
          const payload = JSON.parse(message.slice(2))
          emitEvent(payload[0], payload[1])
        } catch (error) {
          console.error('mini program socket parse error:', error, message)
        }
        return
      }
      if (message.startsWith('44')) {
        try {
          const payload = JSON.parse(message.slice(2))
          emitEvent('connect_error', {
            message: payload.message || 'connect error',
            description: payload
          })
        } catch (error) {
          emitEvent('connect_error', {
            message,
            description: error
          })
        }
        disconnect()
      }
    })
    socketTask.onError((error) => {
      if (disconnected) return
      clearConnectTimer()
      emitEvent('connect_error', {
        message: 'websocket error',
        description: error
      })
      disconnect()
    })
    socketTask.onClose((result) => {
      if (disconnected) return
      clearConnectTimer()
      if (!connected) {
        emitEvent('connect_error', {
          message: 'closed',
          description: result
        })
      }
      disconnected = true
    })
  }
  const socketUrl = buildMiniProgramSocketUrl(baseUrl, options.path || '/socket.io/', options.query || {})
  const adapter = {
    on(event, handler) {
      const handlers = listeners.get(event) || []
      handlers.push(handler)
      listeners.set(event, handlers)
      return adapter
    },
    emit(event, payload) {
      if (!connected || disconnected) return adapter
      if (payload === undefined) {
        sendRawMessage(`42${JSON.stringify([event])}`)
      } else {
        sendRawMessage(`42${JSON.stringify([event, payload])}`)
      }
      return adapter
    },
    disconnect
  }

  connectTimer = setTimeout(() => {
    if (connected || disconnected) return
    emitEvent('connect_error', { message: 'timeout' })
    disconnect()
  }, options.timeout || 20000)

  try {
    const connectResult = socketConnectApi({ url: socketUrl })
    if (connectResult && typeof connectResult.then === 'function') {
      connectResult.then((task) => {
        if (disconnected) return
        bindSocketTask(task)
      }).catch((error) => {
        if (disconnected) return
        clearConnectTimer()
        emitEvent('connect_error', {
          message: 'connect socket failed',
          description: error
        })
        disconnect()
      })
    } else {
      bindSocketTask(connectResult)
    }
  } catch (error) {
    clearConnectTimer()
    setTimeout(() => {
      emitEvent('connect_error', {
        message: 'connect socket failed',
        description: error
      })
    }, 0)
    return adapter
  }

  return adapter
}
const getSocketFactory = () => (isWeixinMiniProgram ? createMiniProgramSocket : createBrowserSocket)
const AUTH_TOKEN_KEY = 'shake_auth_token'
const AUTH_TOKEN_SECURE_KEY = 'shake_auth_token_secure'
const USER_INFO_KEY = 'shake_user_info'
const TOKEN_CIPHER_VERSION = 'v1'

const toHex = (input) => {
  return Array.from(input).map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('')
}

const fromHex = (hex) => {
  if (!hex || hex.length % 2 !== 0) return ''
  let result = ''
  for (let i = 0; i < hex.length; i += 2) {
    const code = parseInt(hex.slice(i, i + 2), 16)
    if (Number.isNaN(code)) return ''
    result += String.fromCharCode(code)
  }
  return result
}

const getDomainCipherSeed = () => `${normalizeBaseUrl(BACKEND_BASE_URL)}|${TOKEN_CIPHER_VERSION}`

const xorCipher = (text, seed) => {
  if (!text || !seed) return ''
  let result = ''
  for (let i = 0; i < text.length; i++) {
    const keyCode = seed.charCodeAt(i % seed.length)
    const valueCode = text.charCodeAt(i) ^ keyCode
    result += String.fromCharCode(valueCode)
  }
  return result
}

const encryptTokenForDomain = (token) => {
  const seed = getDomainCipherSeed()
  const cipher = xorCipher(token, seed)
  return `${TOKEN_CIPHER_VERSION}.${toHex(cipher)}`
}

const decryptTokenForDomain = (payload) => {
  if (!payload || typeof payload !== 'string') return ''
  const [version, cipherHex] = payload.split('.')
  if (version !== TOKEN_CIPHER_VERSION || !cipherHex) return ''
  const cipher = fromHex(cipherHex)
  if (!cipher) return ''
  const seed = getDomainCipherSeed()
  return xorCipher(cipher, seed)
}

const safeGetStorage = (key) => {
  try {
    return uni.getStorageSync(key)
  } catch (e) {
    uni.removeStorageSync(key)
    return ''
  }
}

const saveAuthToken = (token) => {
  if (!token) {
    uni.removeStorageSync(AUTH_TOKEN_KEY)
    uni.removeStorageSync(AUTH_TOKEN_SECURE_KEY)
    return
  }
  const encryptedToken = encryptTokenForDomain(token)
  uni.setStorageSync(AUTH_TOKEN_SECURE_KEY, encryptedToken)
  uni.removeStorageSync(AUTH_TOKEN_KEY)
}

const loadAuthToken = () => {
  const encryptedToken = safeGetStorage(AUTH_TOKEN_SECURE_KEY)
  if (encryptedToken && typeof encryptedToken === 'string') {
    const decodedToken = decryptTokenForDomain(encryptedToken)
    if (decodedToken) return decodedToken
  }
  const legacyToken = safeGetStorage(AUTH_TOKEN_KEY)
  if (legacyToken && typeof legacyToken === 'string') {
    saveAuthToken(legacyToken)
    return legacyToken
  }
  return ''
}

const clearAuthState = () => {
  authToken.value = ''
  userInfo.value = {}
  isLoggedIn.value = false
  uni.removeStorageSync(AUTH_TOKEN_KEY)
  uni.removeStorageSync(AUTH_TOKEN_SECURE_KEY)
  uni.removeStorageSync(USER_INFO_KEY)
}
const syncTokenToVault = (token) => {
  if (!token) return
  uni.request({
    url: `${BACKEND_BASE_URL}/api/token-vault/save`,
    method: 'POST',
    data: { token },
    fail: () => {}
  })
}

// 派生状态 (排行榜和个人排名)
const top100Players = computed(() => {
  return [...playersList.value]
    .sort((a, b) => b.score - a.score)
    .slice(0, 100)
})

// 计算进度条最大值（至少为 1 以防除 0）
const maxScore = computed(() => {
  if (top100Players.value.length === 0) return 1
  return Math.max(top100Players.value[0].score, 1)
})

// 根据最高分动态计算进度条百分比（预留一点缓冲空间）
const getProgressWidth = (score) => {
  const target = maxScore.value > 50 ? maxScore.value * 1.1 : 50
  return Math.min(100, (score / target) * 100)
}

const myRank = computed(() => {
  if (!userInfo.value.userId) return '-'
  const sorted = [...playersList.value].sort((a, b) => b.score - a.score)
  const index = sorted.findIndex(p => p.userId === userInfo.value.userId)
  return index !== -1 ? index + 1 : '-'
})
const statusText = computed(() => (gameActive.value ? `活动进行中: ${timeLeft.value}s` : '等待活动开始'))

const bestRank = ref('--')

// Socket 和 定时器
let socket = null
let timer = null
let lastX = 0, lastY = 0, lastZ = 0, lastUpdate = 0
let accelerometerListening = false
let accelerometerHandler = null
const SHAKE_THRESHOLD = 800 // 摇一摇灵敏度阈值
const PLACEHOLDER_NICKNAMES = new Set(['微信用户', '微信用户昵称'])
const PLACEHOLDER_AVATAR_URLS = new Set(['/static/logo.png', ''])

const isAuthorizedAvatarUrl = (avatarUrl) => {
  const normalizedAvatarUrl = (avatarUrl || '').trim()
  if (!normalizedAvatarUrl) return false
  if (PLACEHOLDER_AVATAR_URLS.has(normalizedAvatarUrl)) return false
  return /^(wxfile:\/\/|https?:\/\/|cloud:\/\/)/i.test(normalizedAvatarUrl)
}

const sanitizeAvatarUrl = (avatarUrl) => {
  const normalizedAvatarUrl = (avatarUrl || '').trim()
  return isAuthorizedAvatarUrl(normalizedAvatarUrl) ? normalizedAvatarUrl : ''
}

const sanitizeNickname = (nickname) => {
  const normalizedNickname = (nickname || '').trim()
  if (!normalizedNickname) return ''
  if (PLACEHOLDER_NICKNAMES.has(normalizedNickname)) return ''
  if (/^User_\d+$/i.test(normalizedNickname)) return ''
  return normalizedNickname
}

const normalizeAuthorizedUserInfo = (rawUserInfo) => {
  return {
    nickName: sanitizeNickname(rawUserInfo?.nickName),
    avatarUrl: sanitizeAvatarUrl(rawUserInfo?.avatarUrl)
  }
}

const isAuthorizedNickname = (nickname) => {
  return !!sanitizeNickname(nickname)
}

const isAuthorizedUserInfoComplete = (rawUserInfo) => {
  const normalized = normalizeAuthorizedUserInfo(rawUserInfo)
  return !!normalized.avatarUrl && isAuthorizedNickname(normalized.nickName)
}

const pendingAuthorizedAvatarUrl = computed(() => sanitizeAvatarUrl(pendingLoginUserInfo.value.avatarUrl))
const hasManualAuthorizedAvatar = computed(() => hasChosenAvatar.value && !!pendingAuthorizedAvatarUrl.value)

const mergeAuthorizedUserInfo = (primary, secondary) => {
  const first = normalizeAuthorizedUserInfo(primary)
  const second = normalizeAuthorizedUserInfo(secondary)
  return {
    nickName: first.nickName || second.nickName,
    avatarUrl: first.avatarUrl || second.avatarUrl
  }
}

const loginWithAuthorizedUserInfo = (authorizedUserInfo) => {
    uni.login({
      provider: 'weixin',
      success: (loginRes) => {
        if (!loginRes.code) {
          uni.showToast({ title: '登录失败，无法获取code', icon: 'none' })
          return
        }

        uni.request({
          url: `${BACKEND_BASE_URL}/api/login`,
          method: 'POST',
          data: {
            code: loginRes.code,
            userInfo: authorizedUserInfo
          },
          success: (res) => {
            const data = res.data || {}
            const token = data.token || (data.data && data.data.token) || ''
            const user = data.user || {}
            
            const normalizedUser = {
              userId: user._id || user.userId || '',
              nickname: sanitizeNickname(authorizedUserInfo.nickName) || sanitizeNickname(user.nickname),
              avatarUrl: sanitizeAvatarUrl(authorizedUserInfo.avatarUrl) || sanitizeAvatarUrl(user.avatarUrl)
            }

            if (!normalizedUser.userId) {
              uni.showToast({ title: '登录失败，请联系管理员', icon: 'none' })
              return
            }
            if (!normalizedUser.nickname) {
              uni.showToast({ title: '未获取到有效昵称，请先授权昵称', icon: 'none' })
              return
            }
            if (!token) {
              console.error('login missing token:', data)
              uni.showToast({ title: '登录失败，未获取到令牌', icon: 'none' })
              return
            }
            if (!isAuthorizedUserInfoComplete({
              nickName: normalizedUser.nickname,
              avatarUrl: normalizedUser.avatarUrl
            })) {
              uni.showToast({ title: '未获取到有效昵称头像，请先手动授权', icon: 'none' })
              return
            }

            authToken.value = token
            userInfo.value = normalizedUser
            isLoggedIn.value = true
            saveAuthToken(authToken.value)
            syncTokenToVault(authToken.value)
            if (normalizedUser.userId) {
              uni.setStorageSync(USER_INFO_KEY, normalizedUser)
            } else {
              uni.removeStorageSync(USER_INFO_KEY)
            }
            uni.showToast({ title: '登录成功', icon: 'success' })
            initSocket()
          },
          fail: () => {
            uni.showToast({ title: '网络异常，登录失败', icon: 'none' })
          }
        })
      },
      fail: () => {
        uni.showToast({ title: '微信登录请求失败', icon: 'none' })
      }
    })
}

const onChooseAvatar = (event) => {
  const avatarUrl = event && event.detail ? event.detail.avatarUrl : ''
  const sanitizedAvatarUrl = sanitizeAvatarUrl(avatarUrl)
  hasChosenAvatar.value = !!sanitizedAvatarUrl
  pendingLoginUserInfo.value = {
    ...pendingLoginUserInfo.value,
    avatarUrl: sanitizedAvatarUrl
  }
}

const requestCombinedUserProfile = () => {
  return new Promise((resolve, reject) => {
    const success = (profileRes) => {
      const profile = profileRes?.userInfo || profileRes || {}
      resolve({
        nickName: profile.nickName || '',
        avatarUrl: profile.avatarUrl || ''
      })
    }
    const fail = (error) => reject(error)

    if (typeof wx !== 'undefined' && typeof wx.getUserProfile === 'function') {
      wx.getUserProfile({
        desc: '用于参与活动排名展示',
        lang: 'zh_CN',
        success,
        fail
      })
      return
    }

    if (typeof uni.getUserProfile === 'function') {
      uni.getUserProfile({
        desc: '用于参与活动排名展示',
        lang: 'zh_CN',
        success,
        fail
      })
      return
    }

    reject(new Error('当前环境不支持一键授权用户信息'))
  })
}

const handleLogin = () => {
  const ensureAuthorizedUserInfoOrToast = (rawUserInfo, message = '请先授权头像和昵称后再登录') => {
    const normalized = normalizeAuthorizedUserInfo(rawUserInfo)
    if (!isAuthorizedUserInfoComplete(normalized)) {
      uni.showToast({ title: message, icon: 'none' })
      return null
    }
    return normalized
  }

  const manualAuthorizedUserInfo = ensureAuthorizedUserInfoOrToast(
    pendingLoginUserInfo.value,
    ''
  )
  if (manualAuthorizedUserInfo) {
    loginWithAuthorizedUserInfo(manualAuthorizedUserInfo)
    return
  }

  requestCombinedUserProfile().then((authorizedUserInfo) => {
    const mergedUserInfo = mergeAuthorizedUserInfo(authorizedUserInfo, pendingLoginUserInfo.value)
    pendingLoginUserInfo.value = mergedUserInfo
    const finalUserInfo = ensureAuthorizedUserInfoOrToast(mergedUserInfo)
    if (!finalUserInfo) return
    loginWithAuthorizedUserInfo(finalUserInfo)
  }).catch((error) => {
    const errMsg = error && (error.errMsg || error.message || '')
    const isCancel = typeof errMsg === 'string' && errMsg.includes('cancel')
    if (isCancel) {
      uni.showToast({ title: '已取消授权，无法登录', icon: 'none' })
      return
    }
    const finalUserInfo = ensureAuthorizedUserInfoOrToast(pendingLoginUserInfo.value)
    if (!finalUserInfo) return
    loginWithAuthorizedUserInfo(finalUserInfo)
  })
}

// 初始化 Socket 连接
const initSocket = () => {
  if (!authToken.value) return
  if (socket) {
    socket.disconnect()
  }
  const socketUrl = getSocketConnectUrl()
  const createSocket = getSocketFactory()
  const socketOptions = {
    path: '/socket.io/',
    timeout: 20000,
    forceNew: true,
    query: {
      token: authToken.value
    }
  }
  if (isWeixinMiniProgram) {
    socketOptions.transports = ['websocket-native']
  } else {
    socketOptions.auth = {
      token: authToken.value
    }
    socketOptions.transports = ['websocket', 'polling']
  }
  socket = createSocket(socketUrl, socketOptions)

  socket.on('connect', () => {
    console.log('Socket connected')
    socket.emit('join_game', userInfo.value)
  })

  socket.on('connect_error', (err) => {
    const message = err && (err.message || err)
    const description = err && err.description ? err.description : ''
    console.error('socket connect_error:', message, description, socketUrl, socketOptions.transports)
    uni.showToast({ title: isWeixinMiniProgram ? '连接失败，请检查socket域名' : '连接失败，请检查服务状态', icon: 'none' })
  })

  socket.on('auth_error', (payload) => {
    const message = payload && payload.message ? payload.message : '登录状态已失效，请重新登录'
    console.error('socket auth_error:', message, socketUrl)
    clearAuthState()
    if (socket) {
      socket.disconnect()
      socket = null
    }
    uni.showToast({ title: '登录状态已失效，请重新登录', icon: 'none' })
  })

  socket.on('player_update', (players) => {
    playersList.value = players
  })

  socket.on('score_update', (players) => {
    playersList.value = players
    // 在高并发架构中，我们信任本地摇动计数（shakeCount），不再每0.5秒强制同步一次，
    // 以免用户掉出前100名后看到自己的分数停滞不动，这能带来最丝滑的体验。
  })

  socket.on('game_started', (data) => {
    gameActive.value = true
    hasEnded.value = false
    shakeCount.value = 0
    timeLeft.value = data.duration
    uni.showToast({ title: '活动开始！', icon: 'none' })
    
    // 启动倒计时
    timer = setInterval(() => {
      if (timeLeft.value > 0) {
        timeLeft.value--
      } else {
        clearInterval(timer)
      }
    }, 1000)
    
    // 开始监听加速度计
    startShakeListen()
  })

  socket.on('game_ended', (data) => {
    gameActive.value = false
    hasEnded.value = true
    clearInterval(timer)
    stopShakeListen()
    
    // 活动结束时，从服务端最后一次下发的 playersList 中找到自己的真实分数进行覆盖同步
    // 以保证小程序的最终显示与大屏幕风云榜绝对一致
    const myFinalData = playersList.value.find(p => p.userId === userInfo.value.userId)
    if (myFinalData) {
      shakeCount.value = myFinalData.score
    }

    // 更新历史最佳排名
    if (bestRank.value === '--' || myRank.value < parseInt(bestRank.value)) {
      bestRank.value = myRank.value
    }

    uni.showModal({
      title: '活动结束',
      content: `您的最终排名是第 ${myRank.value} 名！\n摇动了 ${shakeCount.value} 次`,
      showCancel: false,
      confirmText: '我知道了'
    })
  })
}

// 摇一摇核心逻辑
const startShakeListen = () => {
  if (accelerometerListening) return
  lastX = 0
  lastY = 0
  lastZ = 0
  lastUpdate = Date.now()
  accelerometerHandler = (res) => {
    if (!gameActive.value) return
    
    const curTime = Date.now()
    if ((curTime - lastUpdate) > 100) {
      const diffTime = curTime - lastUpdate
      lastUpdate = curTime
      
      const speed = Math.abs(res.x + res.y + res.z - lastX - lastY - lastZ) / diffTime * 10000
      
      if (speed > SHAKE_THRESHOLD) {
        isShaking.value = true
        setTimeout(() => isShaking.value = false, 300)
        
        // 本地计数增加并上报
        shakeCount.value++
        if (socket) {
          socket.emit('shake')
        }
      }
      
      lastX = res.x
      lastY = res.y
      lastZ = res.z
    }
  }
  uni.startAccelerometer({
    interval: 'game',
    success: () => {
      accelerometerListening = true
      uni.onAccelerometerChange(accelerometerHandler)
    },
    fail: () => {
      accelerometerHandler = null
      uni.showToast({ title: '无法启动传感器，请检查权限', icon: 'none' })
    }
  })
}

const stopShakeListen = () => {
  if (accelerometerHandler && typeof uni.offAccelerometerChange === 'function') {
    uni.offAccelerometerChange(accelerometerHandler)
  }
  accelerometerHandler = null
  accelerometerListening = false
  uni.stopAccelerometer()
}

onUnmounted(() => {
  if (socket) socket.disconnect()
  if (timer) clearInterval(timer)
  stopShakeListen()
})

onMounted(() => {
  const cachedToken = loadAuthToken()
  const cachedUser = safeGetStorage(USER_INFO_KEY)
  const isLegacyIncompleteProfile = !!(
    cachedUser
    && cachedUser.userId
    && (!cachedUser.avatarUrl || cachedUser.nickname === '微信用户')
  )
  if (isLegacyIncompleteProfile) {
    clearAuthState()
    return
  }
  if (cachedToken && cachedUser && cachedUser.userId) {
    authToken.value = cachedToken
    userInfo.value = cachedUser
    isLoggedIn.value = true
    syncTokenToVault(authToken.value)
    initSocket()
  }
})
</script>

<style scoped>
.container {
  width: 100%;
  box-sizing: border-box;
  min-height: 100vh;
  background-color: #F5F5F9; /* 鸿蒙系浅灰背景 */
  font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  padding-bottom: 160rpx;
  overflow-x: hidden;
}

.tab-content {
  width: 100%;
  box-sizing: border-box;
  padding: 40rpx;
  animation: fadeIn 0.3s ease-in-out;
  overflow-x: hidden;
}

/* 首页样式 */
.header {
  margin-top: 60rpx;
  margin-bottom: 40rpx;
}
.title {
  font-size: 56rpx;
  font-weight: 700;
  color: #1A1A1A;
  display: block;
}
.subtitle {
  font-size: 28rpx;
  color: #666;
  margin-top: 10rpx;
  display: block;
}

.card {
  background: #FFFFFF;
  border-radius: 32rpx;
  padding: 40rpx;
  box-shadow: 0 16rpx 48rpx rgba(0, 0, 0, 0.04);
  margin-bottom: 30rpx;
}
.card-title {
  font-size: 36rpx;
  font-weight: 600;
  color: #333;
  display: block;
  margin-bottom: 16rpx;
}
.card-desc {
  font-size: 28rpx;
  color: #999;
  display: block;
  margin-bottom: 40rpx;
}

.login-btn {
  background: linear-gradient(90deg, #007AFF, #00D4FF);
  color: #FFF;
  border-radius: 999rpx;
  font-size: 32rpx;
  border: none;
  box-shadow: 0 8rpx 24rpx rgba(0, 122, 255, 0.3);
  height: 88rpx;
  line-height: 88rpx;
  font-weight: 600;
}

.login-btn::after {
  border: none;
}

.capsule-btn:active {
  opacity: 0.9;
  transform: scale(0.99);
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.profile-auth-capsule {
  display: flex;
  align-items: center;
  gap: 14rpx;
  background: linear-gradient(180deg, #F6FBFF, #F2F8FF);
  border: 2rpx solid #dbeeff;
  border-radius: 999rpx;
  padding: 10rpx 14rpx;
}

.avatar-chip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  border-radius: 999rpx;
  background: #FFFFFF;
  color: #007AFF;
  border: none;
  height: 70rpx;
  line-height: 70rpx;
  padding: 0 20rpx;
  margin: 0;
  font-size: 26rpx;
  box-shadow: 0 6rpx 16rpx rgba(0, 122, 255, 0.12);
}

.avatar-chip::after {
  border: none;
}

.avatar-auth-preview {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
}

.avatar-auth-placeholder {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: #EAF3FF;
  color: #7aa8d8;
  font-size: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.nickname-chip-input {
  flex: 1;
  height: 70rpx;
  line-height: 70rpx;
  border-radius: 999rpx;
  background: #FFFFFF;
  border: 2rpx solid #E9F1FF;
  padding: 0 24rpx;
  font-size: 28rpx;
  color: #333333;
}

.user-info {
  display: flex;
  align-items: center;
  background: #F8F9FA;
  padding: 20rpx;
  border-radius: 20rpx;
}
.avatar {
  width: 80rpx;
  height: 80rpx;
  border-radius: 50%;
  margin-right: 20rpx;
}
.nickname {
  font-size: 32rpx;
  font-weight: 500;
  color: #333;
}

/* 摇一摇页面样式 */
.not-logged-in {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 60vh;
  color: #666;
}
.not-logged-in text {
  margin-bottom: 30rpx;
}

.shake-container {
  display: flex;
  flex-direction: column;
  margin-top: 40rpx;
}

.shake-interaction {
  display: flex;
  flex-direction: column;
  align-items: center;
  background: #FFFFFF;
  border-radius: 32rpx;
  padding: 40rpx;
  box-shadow: 0 16rpx 48rpx rgba(0, 0, 0, 0.04);
  margin-bottom: 30rpx;
}

.status-box {
  background: rgba(0, 0, 0, 0.05);
  padding: 16rpx 40rpx;
  border-radius: 40rpx;
  margin-bottom: 60rpx;
}
.status-text {
  font-size: 32rpx;
  color: #666;
  font-weight: 600;
}
.status-text.active {
  color: #FF3B30;
}

.shake-circle {
  width: 400rpx;
  height: 400rpx;
  background: linear-gradient(135deg, #007AFF, #0055FF);
  border-radius: 50%;
  display: flex;
  justify-content: center;
  align-items: center;
  box-shadow: 0 20rpx 60rpx rgba(0, 122, 255, 0.4);
  margin-bottom: 80rpx;
  transition: transform 0.1s;
}
.shake-icon {
  font-size: 160rpx;
}
.shaking {
  animation: shakeAnim 0.3s ease-in-out;
}

.score-board {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.score-label {
  font-size: 28rpx;
  color: #999;
}
.score-number {
  font-size: 100rpx;
  font-weight: 800;
  color: #333;
  margin-top: 10rpx;
}
.my-rank-label {
  margin-top: 20rpx;
  font-size: 32rpx;
  color: #007AFF;
  font-weight: bold;
}

/* 摇一摇内嵌排行榜样式 */
.inline-rank-board {
  background: #FFFFFF;
  border-radius: 32rpx;
  box-shadow: 0 16rpx 48rpx rgba(0, 0, 0, 0.04);
  overflow: hidden;
}
.inline-rank-header {
  padding: 30rpx;
  background: linear-gradient(135deg, #007AFF, #00D4FF);
  text-align: center;
}
.inline-rank-title {
  font-size: 36rpx;
  font-weight: bold;
  color: #FFF;
}
.inline-rank-list {
  height: 500rpx;
  padding: 20rpx;
  box-sizing: border-box;
}

/* 覆盖原来rank-item相关的样式为内嵌适用 */
.rank-item {
  display: flex;
  align-items: center;
  background: #F8F9FA;
  border-radius: 20rpx;
  padding: 16rpx 20rpx;
  margin-bottom: 16rpx;
}
.rank-num {
  width: 50rpx;
  font-size: 32rpx;
  font-weight: bold;
  color: #999;
  text-align: center;
}
.rank-num.top-3 {
  color: #FF9500;
  font-size: 40rpx;
}
.rank-avatar {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  margin: 0 20rpx;
  background-color: #e0e0e0;
}
.rank-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.rank-name {
  font-size: 28rpx;
  font-weight: 500;
  color: #333;
  margin-bottom: 12rpx;
}
.progress-bar-container {
  width: 100%;
  height: 12rpx;
  background: rgba(0, 122, 255, 0.1);
  border-radius: 6rpx;
  overflow: hidden;
}
.progress-bar {
  height: 100%;
  background: linear-gradient(90deg, #00D4FF, #007AFF);
  border-radius: 6rpx;
  transition: width 0.3s ease-out; /* 使得进度增加时有动画效果 */
}
.rank-score {
  display: flex;
  align-items: baseline;
  width: 120rpx;
  justify-content: flex-end;
}
.score-val {
  font-size: 36rpx;
  font-weight: bold;
  color: #007AFF;
}
.score-unit {
  font-size: 24rpx;
  color: #666;
  margin-left: 4rpx;
}
.empty-rank {
  text-align: center;
  padding-top: 60rpx;
  color: #999;
  font-size: 28rpx;
}

/* 我的页面样式 */
.profile-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 80rpx;
  margin-bottom: 60rpx;
}
.avatar-large {
  width: 160rpx;
  height: 160rpx;
  border-radius: 50%;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 24rpx rgba(0, 0, 0, 0.1);
}
.nickname-large {
  font-size: 40rpx;
  font-weight: 700;
  color: #333;
}

.stats-card {
  display: flex;
  justify-content: space-around;
  background: #FFF;
  border-radius: 32rpx;
  padding: 40rpx;
  box-shadow: 0 16rpx 48rpx rgba(0, 0, 0, 0.04);
}
.stat-item {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.stat-value {
  font-size: 48rpx;
  font-weight: 700;
  color: #007AFF;
  margin-bottom: 10rpx;
}
.stat-label {
  font-size: 24rpx;
  color: #999;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(20rpx); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes shakeAnim {
  0% { transform: rotate(0deg) scale(1); }
  25% { transform: rotate(-15deg) scale(1.05); }
  50% { transform: rotate(0deg) scale(1.1); }
  75% { transform: rotate(15deg) scale(1.05); }
  100% { transform: rotate(0deg) scale(1); }
}
</style>
