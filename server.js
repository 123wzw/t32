const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.send(`
    <html>
      <head><title>WebRTC 信令服务</title></head>
      <body>
        <h1>WebRTC 信令服务运行中</h1>
        <p><a href="/console.html">设备控制台</a></p>
        <p><a href="/remote.html">远程控制端</a></p>
      </body>
    </html>
  `);
});

const peers = {
  console: null,
  remote: null
};

io.on('connection', (socket) => {
  console.log(`客户端连接: ${socket.id}`);

  socket.on('join', (role) => {
    console.log(`${role} 端加入: ${socket.id}`);
    
    if (role === 'console') {
      peers.console = socket.id;
      socket.role = 'console';
    } else if (role === 'remote') {
      peers.remote = socket.id;
      socket.role = 'remote';
    }

    if (peers.console && peers.remote) {
      io.to(peers.console).emit('remote-connected');
      io.to(peers.remote).emit('console-connected');
      console.log('两端已就绪，可以开始通信');
    }

    socket.emit('joined', role);
  });

  socket.on('offer', (data) => {
    console.log('收到 SDP Offer, 转发给远程端');
    if (peers.remote) {
      io.to(peers.remote).emit('offer', data);
    }
  });

  socket.on('answer', (data) => {
    console.log('收到 SDP Answer, 转发给控制台');
    if (peers.console) {
      io.to(peers.console).emit('answer', data);
    }
  });

  socket.on('ice-candidate', (data) => {
    console.log(`收到 ICE Candidate, 转发给 ${data.target}`);
    const targetId = data.target === 'remote' ? peers.remote : peers.console;
    if (targetId) {
      io.to(targetId).emit('ice-candidate', data);
    }
  });

  socket.on('control-command', (data) => {
    console.log(`收到控制指令: x=${data.x}, y=${data.y}`);
    if (peers.console) {
      io.to(peers.console).emit('control-command', data);
    }
  });

  socket.on('disconnect', () => {
    console.log(`${socket.role || '客户端'}断开连接: ${socket.id}`);
    
    if (socket.role === 'console') {
      peers.console = null;
      if (peers.remote) {
        io.to(peers.remote).emit('console-disconnected');
      }
    } else if (socket.role === 'remote') {
      peers.remote = null;
      if (peers.console) {
        io.to(peers.console).emit('remote-disconnected');
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`信令服务器运行在 http://localhost:${PORT}`);
  console.log(`设备控制台: http://localhost:${PORT}/console.html`);
  console.log(`远程控制端: http://localhost:${PORT}/remote.html`);
});
