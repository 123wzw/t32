const socket = io();

const remoteVideo = document.getElementById('remoteVideo');
const videoContainer = document.querySelector('.video-container.remote');
const videoPlaceholder = document.getElementById('videoPlaceholder');
const connectBtn = document.getElementById('connectBtn');
const sendCoordBtn = document.getElementById('sendCoordBtn');
const randomBtn = document.getElementById('randomBtn');
const coordXInput = document.getElementById('coordX');
const coordYInput = document.getElementById('coordY');
const touchPad = document.getElementById('touchPad');
const touchPadCtx = touchPad.getContext('2d');
const signalStatus = document.getElementById('signalStatus');
const peerStatus = document.getElementById('peerStatus');
const webrtcStatus = document.getElementById('webrtcStatus');
const logArea = document.getElementById('logArea');
const statsOverlay = document.getElementById('statsOverlay');
const statsFps = document.getElementById('statsFps');
const statsLoss = document.getElementById('statsLoss');
const statsRtt = document.getElementById('statsRtt');

let peerConnection = null;
let lastSentPosition = { x: 0, y: 0 };
let isDragging = false;
let lastSendTime = 0;
const SEND_THROTTLE_INTERVAL = 50;
let pendingCommand = null;
let statsIntervalId = null;
let lastStatsData = null;
const STATS_INTERVAL = 1000;

const iceServers = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

function log(message, type = 'info') {
  const time = new Date().toLocaleTimeString();
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.innerHTML = `<span class="log-time">[${time}]</span>${message}`;
  logArea.appendChild(entry);
  logArea.scrollTop = logArea.scrollHeight;
}

function setStatus(element, status) {
  element.className = `status-value ${status}`;
  const statusText = {
    connected: '已连接',
    disconnected: '未连接',
    connecting: '连接中'
  };
  element.textContent = statusText[status] || status;
}

function initTouchPad() {
  touchPadCtx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  touchPadCtx.fillRect(0, 0, touchPad.width, touchPad.height);
  
  touchPadCtx.strokeStyle = 'rgba(0, 212, 255, 0.2)';
  touchPadCtx.lineWidth = 1;
  for (let i = 0; i <= touchPad.width; i += 40) {
    touchPadCtx.beginPath();
    touchPadCtx.moveTo(i, 0);
    touchPadCtx.lineTo(i, touchPad.height);
    touchPadCtx.stroke();
  }
  for (let i = 0; i <= touchPad.height; i += 30) {
    touchPadCtx.beginPath();
    touchPadCtx.moveTo(0, i);
    touchPadCtx.lineTo(touchPad.width, i);
    touchPadCtx.stroke();
  }
}

function drawTouchPoint(x, y) {
  initTouchPad();
  
  const scaleX = 640 / touchPad.width;
  const scaleY = 480 / touchPad.height;
  const videoX = Math.round(x * scaleX);
  const videoY = Math.round(y * scaleY);
  
  touchPadCtx.beginPath();
  touchPadCtx.arc(x, y, 12, 0, Math.PI * 2);
  touchPadCtx.fillStyle = 'rgba(239, 68, 68, 0.7)';
  touchPadCtx.fill();
  touchPadCtx.strokeStyle = '#fff';
  touchPadCtx.lineWidth = 2;
  touchPadCtx.stroke();
  
  touchPadCtx.fillStyle = '#fff';
  touchPadCtx.font = 'bold 12px monospace';
  touchPadCtx.textAlign = 'center';
  touchPadCtx.fillText(`(${videoX}, ${videoY})`, x, y - 20);
  
  return { x: videoX, y: videoY };
}

socket.on('connect', () => {
  setStatus(signalStatus, 'connected');
  log('已连接到信令服务器', 'success');
  socket.emit('join', 'remote');
});

socket.on('disconnect', () => {
  setStatus(signalStatus, 'disconnected');
  setStatus(peerStatus, 'disconnected');
  setStatus(webrtcStatus, 'disconnected');
  sendCoordBtn.disabled = true;
  randomBtn.disabled = true;
  log('与信令服务器断开连接', 'error');
});

socket.on('joined', (role) => {
  log(`已作为 ${role} 加入房间`, 'success');
});

socket.on('console-connected', () => {
  setStatus(peerStatus, 'connected');
  log('控制台已连接，可以开始连接', 'success');
  connectBtn.disabled = false;
});

socket.on('console-disconnected', () => {
  setStatus(peerStatus, 'disconnected');
  setStatus(webrtcStatus, 'disconnected');
  sendCoordBtn.disabled = true;
  randomBtn.disabled = true;
  videoContainer.classList.remove('connected');
  stopStatsCollection();
  log('控制台已断开连接', 'error');
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
});

socket.on('offer', async (data) => {
  log('收到 SDP Offer', 'info');
  
  try {
    peerConnection = new RTCPeerConnection(iceServers);
    
    peerConnection.ontrack = (event) => {
      log('收到视频流', 'success');
      remoteVideo.srcObject = event.streams[0];
      videoContainer.classList.add('connected');
    };
    
    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        log('发送 ICE Candidate 给控制台', 'info');
        socket.emit('ice-candidate', {
          target: 'console',
          candidate: event.candidate
        });
      }
    };
    
    peerConnection.onconnectionstatechange = () => {
      const state = peerConnection.connectionState;
      log(`WebRTC 连接状态: ${state}`, 'info');
      
      if (state === 'connected') {
        setStatus(webrtcStatus, 'connected');
        log('WebRTC 连接已建立，可以发送控制指令', 'success');
        sendCoordBtn.disabled = false;
        randomBtn.disabled = false;
        connectBtn.disabled = true;
        connectBtn.textContent = '已连接';
        startStatsCollection();
      } else if (state === 'failed' || state === 'disconnected') {
        setStatus(webrtcStatus, 'disconnected');
        sendCoordBtn.disabled = true;
        randomBtn.disabled = true;
        videoContainer.classList.remove('connected');
        log('WebRTC 连接断开', 'error');
        stopStatsCollection();
      }
    };
    
    await peerConnection.setRemoteDescription(new RTCSessionDescription(data));
    log('已设置远程描述', 'success');
    
    log('正在创建 SDP Answer...', 'info');
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    
    log('发送 SDP Answer 给控制台', 'info');
    socket.emit('answer', answer);
    
  } catch (e) {
    log(`处理 SDP Offer 失败: ${e}`, 'error');
  }
});

socket.on('answer', async (data) => {
  log('收到 SDP Answer', 'info');
});

socket.on('ice-candidate', async (data) => {
  log('收到 ICE Candidate', 'info');
  if (peerConnection && data.candidate) {
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (e) {
      log(`添加 ICE 候选失败: ${e}`, 'error');
    }
  }
});

connectBtn.addEventListener('click', async () => {
  log('等待控制台发起连接...', 'info');
  setStatus(webrtcStatus, 'connecting');
});

function sendControlCommand(x, y) {
  const command = { x: parseInt(x), y: parseInt(y) };
  log(`发送控制指令: x=${command.x}, y=${command.y}`, 'command');
  socket.emit('control-command', command);
  lastSentPosition = command;
}

function throttledSend(x, y) {
  const now = Date.now();
  if (now - lastSendTime >= SEND_THROTTLE_INTERVAL) {
    lastSendTime = now;
    sendControlCommand(x, y);
    pendingCommand = null;
  } else {
    pendingCommand = { x: parseInt(x), y: parseInt(y) };
    if (!pendingCommand.timeoutId) {
      pendingCommand.timeoutId = setTimeout(() => {
        if (pendingCommand) {
          sendControlCommand(pendingCommand.x, pendingCommand.y);
          pendingCommand = null;
        }
      }, SEND_THROTTLE_INTERVAL);
    }
  }
}

function flushPendingCommand() {
  if (pendingCommand && pendingCommand.timeoutId) {
    clearTimeout(pendingCommand.timeoutId);
    if (pendingCommand.x !== undefined) {
      sendControlCommand(pendingCommand.x, pendingCommand.y);
    }
    pendingCommand = null;
  }
}

async function getWebRtcStats() {
  if (!peerConnection || peerConnection.connectionState !== 'connected') {
    return null;
  }

  try {
    const stats = await peerConnection.getStats();
    let result = {
      fps: 0,
      packetsLost: 0,
      packetsReceived: 0,
      lossRate: 0,
      rtt: 0
    };

    stats.forEach(report => {
      if (report.type === 'inbound-rtp' && report.mediaType === 'video') {
        result.packetsLost = report.packetsLost || 0;
        result.packetsReceived = report.packetsReceived || 0;
        
        if (report.framesPerSecond !== undefined) {
          result.fps = Math.round(report.framesPerSecond);
        }
        
        if (lastStatsData && lastStatsData.timestamp) {
          const timeDiff = (report.timestamp - lastStatsData.timestamp) / 1000;
          if (timeDiff > 0 && report.framesReceived !== undefined && lastStatsData.framesReceived !== undefined) {
            const frameDiff = report.framesReceived - lastStatsData.framesReceived;
            const calculatedFps = Math.round(frameDiff / timeDiff);
            if (calculatedFps > 0 && calculatedFps < 120) {
              result.fps = calculatedFps;
            }
          }
        }
        
        lastStatsData = {
          timestamp: report.timestamp,
          framesReceived: report.framesReceived || 0,
          packetsLost: report.packetsLost || 0,
          packetsReceived: report.packetsReceived || 0
        };
      }
      
      if (report.type === 'candidate-pair' && report.state === 'succeeded') {
        if (report.currentRoundTripTime !== undefined) {
          result.rtt = Math.round(report.currentRoundTripTime * 1000);
        } else if (report.roundTripTime !== undefined) {
          result.rtt = Math.round(report.roundTripTime * 1000);
        }
      }
      
      if (report.type === 'transport') {
        if (report.currentRoundTripTime !== undefined && result.rtt === 0) {
          result.rtt = Math.round(report.currentRoundTripTime * 1000);
        }
      }
    });

    if (result.packetsReceived > 0) {
      result.lossRate = (result.packetsLost / (result.packetsLost + result.packetsReceived)) * 100;
    }

    return result;
  } catch (e) {
    log(`获取统计数据失败: ${e}`, 'error');
    return null;
  }
}

function updateStatsDisplay(stats) {
  if (!stats) {
    statsFps.textContent = '--';
    statsLoss.textContent = '--';
    statsRtt.textContent = '--';
    statsOverlay.classList.remove('warning');
    statsFps.classList.remove('warning');
    statsLoss.classList.remove('warning');
    statsRtt.classList.remove('warning');
    return;
  }

  statsFps.textContent = stats.fps > 0 ? `${stats.fps}` : '--';
  
  const lossPercent = stats.lossRate.toFixed(2);
  statsLoss.textContent = `${lossPercent}%`;
  
  statsRtt.textContent = stats.rtt > 0 ? `${stats.rtt}ms` : '--';

  const isHighLoss = stats.lossRate > 5;
  
  if (isHighLoss) {
    statsOverlay.classList.add('warning');
    statsLoss.classList.add('warning');
  } else {
    statsOverlay.classList.remove('warning');
    statsLoss.classList.remove('warning');
  }

  if (stats.fps > 0 && stats.fps < 15) {
    statsFps.classList.add('warning');
  } else {
    statsFps.classList.remove('warning');
  }

  if (stats.rtt > 300) {
    statsRtt.classList.add('warning');
  } else {
    statsRtt.classList.remove('warning');
  }
}

async function collectAndDisplayStats() {
  const stats = await getWebRtcStats();
  updateStatsDisplay(stats);
}

function startStatsCollection() {
  if (statsIntervalId) {
    clearInterval(statsIntervalId);
  }
  lastStatsData = null;
  statsIntervalId = setInterval(collectAndDisplayStats, STATS_INTERVAL);
  collectAndDisplayStats();
  log('已启动 WebRTC 统计数据采集', 'info');
}

function stopStatsCollection() {
  if (statsIntervalId) {
    clearInterval(statsIntervalId);
    statsIntervalId = null;
    lastStatsData = null;
    updateStatsDisplay(null);
    log('已停止 WebRTC 统计数据采集', 'info');
  }
}

sendCoordBtn.addEventListener('click', () => {
  const x = coordXInput.value;
  const y = coordYInput.value;
  sendControlCommand(x, y);
});

randomBtn.addEventListener('click', () => {
  const x = Math.floor(Math.random() * 640);
  const y = Math.floor(Math.random() * 480);
  coordXInput.value = x;
  coordYInput.value = y;
  sendControlCommand(x, y);
});

touchPad.addEventListener('mousedown', (e) => {
  if (webrtcStatus.classList.contains('connected')) {
    isDragging = true;
    const rect = touchPad.getBoundingClientRect();
    const scaleX = touchPad.width / rect.width;
    const scaleY = touchPad.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    
    const videoCoords = drawTouchPoint(x, y);
    coordXInput.value = videoCoords.x;
    coordYInput.value = videoCoords.y;
    throttledSend(videoCoords.x, videoCoords.y);
  }
});

touchPad.addEventListener('mousemove', (e) => {
  const rect = touchPad.getBoundingClientRect();
  const scaleX = touchPad.width / rect.width;
  const scaleY = touchPad.height / rect.height;
  const x = (e.clientX - rect.left) * scaleX;
  const y = (e.clientY - rect.top) * scaleY;
  
  const videoCoords = drawTouchPoint(x, y);
  
  if (isDragging && webrtcStatus.classList.contains('connected')) {
    coordXInput.value = videoCoords.x;
    coordYInput.value = videoCoords.y;
    throttledSend(videoCoords.x, videoCoords.y);
  }
});

touchPad.addEventListener('mouseup', () => {
  if (isDragging) {
    isDragging = false;
    flushPendingCommand();
  }
});

touchPad.addEventListener('mouseleave', () => {
  if (isDragging) {
    isDragging = false;
    flushPendingCommand();
  }
});

coordXInput.addEventListener('input', () => {
  const x = parseInt(coordXInput.value) || 0;
  const y = parseInt(coordYInput.value) || 0;
  const scaleX = touchPad.width / 640;
  const scaleY = touchPad.height / 480;
  drawTouchPoint(x * scaleX, y * scaleY);
});

coordYInput.addEventListener('input', () => {
  const x = parseInt(coordXInput.value) || 0;
  const y = parseInt(coordYInput.value) || 0;
  const scaleX = touchPad.width / 640;
  const scaleY = touchPad.height / 480;
  drawTouchPoint(x * scaleX, y * scaleY);
});

initTouchPad();

log('远程控制端已加载', 'info');
log('等待控制台连接...', 'info');
