const socket = io();

const localVideo = document.getElementById('localVideo');
const overlayCanvas = document.getElementById('overlayCanvas');
const canvasCtx = overlayCanvas.getContext('2d');
const startCameraBtn = document.getElementById('startCameraBtn');
const startStreamBtn = document.getElementById('startStreamBtn');
const signalStatus = document.getElementById('signalStatus');
const peerStatus = document.getElementById('peerStatus');
const webrtcStatus = document.getElementById('webrtcStatus');
const coordX = document.getElementById('coordX');
const coordY = document.getElementById('coordY');
const logArea = document.getElementById('logArea');

let localStream = null;
let peerConnection = null;
let currentPosition = { x: 0, y: 0 };
let isDrawPending = false;
let lastLogTime = 0;
const LOG_THROTTLE_INTERVAL = 200;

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

function initCanvas() {
  const rect = localVideo.getBoundingClientRect();
  overlayCanvas.width = rect.width;
  overlayCanvas.height = rect.height;
  drawPoint();
}

function drawPoint() {
  canvasCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  
  const { x, y } = currentPosition;
  const videoWidth = localVideo.videoWidth || 640;
  const videoHeight = localVideo.videoHeight || 480;
  const scaleX = overlayCanvas.width / videoWidth;
  const scaleY = overlayCanvas.height / videoHeight;
  
  const drawX = x * scaleX;
  const drawY = y * scaleY;
  
  canvasCtx.beginPath();
  canvasCtx.arc(drawX, drawY, 15, 0, Math.PI * 2);
  canvasCtx.fillStyle = 'rgba(239, 68, 68, 0.7)';
  canvasCtx.fill();
  canvasCtx.strokeStyle = '#fff';
  canvasCtx.lineWidth = 3;
  canvasCtx.stroke();
  
  canvasCtx.beginPath();
  canvasCtx.arc(drawX, drawY, 5, 0, Math.PI * 2);
  canvasCtx.fillStyle = '#fff';
  canvasCtx.fill();
  
  canvasCtx.fillStyle = '#fff';
  canvasCtx.font = 'bold 14px monospace';
  canvasCtx.textAlign = 'center';
  canvasCtx.fillText(`(${x}, ${y})`, drawX, drawY - 25);
  
  canvasCtx.strokeStyle = 'rgba(239, 68, 68, 0.5)';
  canvasCtx.lineWidth = 1;
  canvasCtx.setLineDash([5, 5]);
  canvasCtx.beginPath();
  canvasCtx.moveTo(drawX, 0);
  canvasCtx.lineTo(drawX, overlayCanvas.height);
  canvasCtx.stroke();
  canvasCtx.beginPath();
  canvasCtx.moveTo(0, drawY);
  canvasCtx.lineTo(overlayCanvas.width, drawY);
  canvasCtx.stroke();
  canvasCtx.setLineDash([]);
}

function requestDraw() {
  if (!isDrawPending) {
    isDrawPending = true;
    requestAnimationFrame(() => {
      drawPoint();
      isDrawPending = false;
    });
  }
}

function throttledLog(message, type = 'info') {
  const now = Date.now();
  if (now - lastLogTime >= LOG_THROTTLE_INTERVAL) {
    lastLogTime = now;
    log(message, type);
  }
}

socket.on('connect', () => {
  setStatus(signalStatus, 'connected');
  log('已连接到信令服务器', 'success');
  socket.emit('join', 'console');
});

socket.on('disconnect', () => {
  setStatus(signalStatus, 'disconnected');
  setStatus(peerStatus, 'disconnected');
  setStatus(webrtcStatus, 'disconnected');
  log('与信令服务器断开连接', 'error');
});

socket.on('joined', (role) => {
  log(`已作为 ${role} 加入房间`, 'success');
});

socket.on('remote-connected', () => {
  setStatus(peerStatus, 'connected');
  log('远程端已连接，可以开始推流', 'success');
  if (localStream) {
    startStreamBtn.disabled = false;
  }
});

socket.on('remote-disconnected', () => {
  setStatus(peerStatus, 'disconnected');
  setStatus(webrtcStatus, 'disconnected');
  startStreamBtn.disabled = true;
  log('远程端已断开连接', 'error');
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
});

socket.on('offer', async (data) => {
  log('收到 SDP Offer', 'info');
});

socket.on('answer', async (data) => {
  log('收到 SDP Answer', 'info');
  if (peerConnection) {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(data));
    log('已设置远程描述', 'success');
  }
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

socket.on('control-command', (data) => {
  throttledLog(`收到控制指令: x=${data.x}, y=${data.y}`, 'command');
  currentPosition = { x: data.x, y: data.y };
  coordX.textContent = data.x;
  coordY.textContent = data.y;
  requestDraw();
});

startCameraBtn.addEventListener('click', async () => {
  try {
    log('正在请求摄像头权限...', 'info');
    localStream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480 },
      audio: false
    });
    
    localVideo.srcObject = localStream;
    log('摄像头已启动', 'success');
    startCameraBtn.disabled = true;
    startCameraBtn.textContent = '摄像头已启动';
    
    setTimeout(() => {
      initCanvas();
      drawPoint();
    }, 500);
    
    if (peerStatus.classList.contains('connected')) {
      startStreamBtn.disabled = false;
    }
  } catch (e) {
    log(`启动摄像头失败: ${e}`, 'error');
  }
});

startStreamBtn.addEventListener('click', async () => {
  if (!localStream) {
    log('请先启动摄像头', 'error');
    return;
  }
  
  try {
    setStatus(webrtcStatus, 'connecting');
    log('正在创建 WebRTC 连接...', 'info');
    
    peerConnection = new RTCPeerConnection(iceServers);
    
    localStream.getTracks().forEach(track => {
      peerConnection.addTrack(track, localStream);
    });
    
    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        log('发送 ICE Candidate 给远程端', 'info');
        socket.emit('ice-candidate', {
          target: 'remote',
          candidate: event.candidate
        });
      }
    };
    
    peerConnection.onconnectionstatechange = () => {
      const state = peerConnection.connectionState;
      log(`WebRTC 连接状态: ${state}`, 'info');
      
      if (state === 'connected') {
        setStatus(webrtcStatus, 'connected');
        log('WebRTC 连接已建立，正在推流', 'success');
        startStreamBtn.disabled = true;
        startStreamBtn.textContent = '正在推流';
      } else if (state === 'failed' || state === 'disconnected') {
        setStatus(webrtcStatus, 'disconnected');
        log('WebRTC 连接断开', 'error');
      }
    };
    
    peerConnection.onicegatheringstatechange = () => {
      log(`ICE 收集状态: ${peerConnection.iceGatheringState}`, 'info');
    };
    
    log('正在创建 SDP Offer...', 'info');
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    
    log('发送 SDP Offer 给远程端', 'info');
    socket.emit('offer', offer);
    
  } catch (e) {
    log(`创建 WebRTC 连接失败: ${e}`, 'error');
    setStatus(webrtcStatus, 'disconnected');
  }
});

window.addEventListener('resize', () => {
  if (localStream) {
    initCanvas();
    drawPoint();
  }
});

log('设备控制台已加载', 'info');
log('请先启动摄像头，等待远程端连接后开始推流', 'info');
