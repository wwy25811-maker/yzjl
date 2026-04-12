<template>
  <view class="floating-nav">
    <!-- 滑块背景光效 -->
    <view class="active-indicator" :style="{ transform: `translateX(${current * 100}%)` }">
      <view class="glow-blob"></view>
    </view>
    
    <view class="nav-item" :class="{ active: current === 0 }" @click="switchTab(0)">
      <text class="icon">🏠</text>
      <text class="text">首页</text>
    </view>
    <view class="nav-item shake-btn" :class="{ active: current === 1 }" @click="switchTab(1)">
      <view class="immersive-glow" v-if="current === 1"></view>
      <text class="icon">👋</text>
      <text class="text">摇一摇</text>
    </view>
    <view class="nav-item" :class="{ active: current === 2 }" @click="switchTab(2)">
      <text class="icon">👤</text>
      <text class="text">我的</text>
    </view>
  </view>
</template>

<script setup>
import { ref } from 'vue'

const props = defineProps({
  current: {
    type: Number,
    default: 0
  }
})

const emit = defineEmits(['update:current'])

const switchTab = (index) => {
  emit('update:current', index)
}
</script>

<style scoped>
.floating-nav {
  position: fixed;
  bottom: 70rpx;
  left: 50%;
  transform: translateX(-50%);
  width: 90%;
  height: 120rpx;
  background: rgba(255, 255, 255, 0.6);
  border-radius: 60rpx;
  display: flex;
  align-items: center;
  box-shadow: 0 8rpx 32rpx rgba(0, 0, 0, 0.1), inset 0 2rpx 0 rgba(255, 255, 255, 0.5);
  z-index: 1000;
  /* 去除 overflow: hidden 防止凸起的按钮被裁剪 */
}

/* 滑动指示器背景光效 */
.active-indicator {
  display: none;
  position: absolute;
  top: 0;
  left: 0;
  width: 33.333%; /* 三个选项卡平分 */
  height: 100%;
  transition: transform 0.5s cubic-bezier(0.34, 1.56, 0.64, 1); /* Q弹的阻尼感 */
  z-index: 0;
  pointer-events: none;
  display: flex;
  justify-content: center;
  align-items: center;
}

/* 指示器内的主发光点 */
.glow-blob {
  width: 100rpx;
  height: 100rpx;
  background: radial-gradient(circle, rgba(0, 122, 255, 0.2) 0%, rgba(0, 212, 255, 0) 70%);
  border-radius: 50%;
  filter: blur(8px);
  animation: blob-pulse 2s infinite alternate ease-in-out;
}

@keyframes blob-pulse {
  0% { transform: scale(1); opacity: 0.6; }
  100% { transform: scale(1.4); opacity: 1; }
}

.nav-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  position: relative;
  flex: 1;
  height: 100%;
  transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1);
  z-index: 1;
}

.nav-item .icon {
  font-size: 40rpx;
  margin-bottom: 4rpx;
  color: #666;
  transition: all 0.3s;
}

.nav-item .text {
  font-size: 20rpx;
  color: #999;
  font-weight: 500;
}

.nav-item.active .icon {
  color: #007AFF;
  transform: translateY(-4rpx) scale(1.1);
}

.nav-item.active .text {
  color: #333;
}

/* 沉浸光效悬浮按钮 */
.shake-btn {
  position: relative;
  top: -20rpx;
}

.shake-btn .icon {
  width: 100rpx;
  height: 100rpx;
  background: linear-gradient(135deg, #007AFF, #00D4FF);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 50rpx;
  box-shadow: 0 10rpx 20rpx rgba(0, 122, 255, 0.4);
  z-index: 2;
  border: 6rpx solid rgba(255, 255, 255, 0.8);
  flex-shrink: 0;
}

.shake-btn .text {
  margin-top: 10rpx;
}

.shake-btn.active .icon {
  transform: scale(1.1);
  box-shadow: 0 12rpx 24rpx rgba(0, 122, 255, 0.6);
}

/* 光效动画 */
.immersive-glow {
  display: none;
  position: absolute;
  top: 50%;
  left: 50%;
  width: 120rpx;
  height: 120rpx;
  background: radial-gradient(circle, rgba(0, 212, 255, 0.8) 0%, rgba(0, 122, 255, 0) 70%);
  transform: translate(-50%, -80%);
  border-radius: 50%;
  z-index: 1;
  animation: pulse 2s infinite alternate;
}

@keyframes pulse {
  0% {
    transform: translate(-50%, -80%) scale(0.9);
    opacity: 0.5;
  }
  100% {
    transform: translate(-50%, -80%) scale(1.3);
    opacity: 1;
  }
}
</style>
