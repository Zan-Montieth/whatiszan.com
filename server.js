const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

// Serve static files
app.use(express.static('public'));

// Game state
const rooms = new Map();

// Generate random room code
function generateRoomCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);

  // Create a new room
  socket.on('create-room', (callback) => {
    const roomCode = generateRoomCode();
    rooms.set(roomCode, {
      host: socket.id,
      players: new Map(),
      gameState: 'lobby',
      currentQuestion: null,
      buzzedPlayer: null
    });
    
    socket.join(roomCode);
    socket.roomCode = roomCode;
    socket.isHost = true;
    
    console.log(`Room created: ${roomCode}`);
    callback({ success: true, roomCode });
  });

  // Join existing room
  socket.on('join-room', ({ roomCode, playerName }, callback) => {
    const room = rooms.get(roomCode);
    
    if (!room) {
      callback({ success: false, error: 'Room not found' });
      return;
    }

    if (room.gameState !== 'lobby') {
      callback({ success: false, error: 'Game already in progress' });
      return;
    }

    socket.join(roomCode);
    socket.roomCode = roomCode;
    socket.playerName = playerName;
    
    room.players.set(socket.id, {
      id: socket.id,
      name: playerName,
      score: 0
    });

    // Notify host and all players
    io.to(roomCode).emit('player-joined', {
      players: Array.from(room.players.values())
    });

    callback({ success: true });
  });

  // Start game (host only)
  socket.on('start-game', () => {
    if (!socket.isHost) return;
    
    const room = rooms.get(socket.roomCode);
    if (room) {
      room.gameState = 'playing';
      io.to(socket.roomCode).emit('game-started');
    }
  });

  // Host asks a question
  socket.on('ask-question', ({ question, answer, points }) => {
    if (!socket.isHost) return;
    
    const room = rooms.get(socket.roomCode);
    if (room) {
      room.currentQuestion = { question, answer, points };
      room.buzzedPlayer = null;
      
      io.to(socket.roomCode).emit('question-asked', { question, points });
    }
  });

  // Player buzzes in
  socket.on('buzz', () => {
    const room = rooms.get(socket.roomCode);
    if (!room || !room.currentQuestion || room.buzzedPlayer) return;
    
    room.buzzedPlayer = socket.id;
    const player = room.players.get(socket.id);
    
    io.to(socket.roomCode).emit('player-buzzed', {
      playerId: socket.id,
      playerName: player.name
    });
  });

  // Host judges answer
  socket.on('judge-answer', ({ correct }) => {
    if (!socket.isHost) return;
    
    const room = rooms.get(socket.roomCode);
    if (!room || !room.buzzedPlayer) return;
    
    const player = room.players.get(room.buzzedPlayer);
    if (player && room.currentQuestion) {
      if (correct) {
        player.score += room.currentQuestion.points;
      } else {
        player.score -= room.currentQuestion.points;
      }
      
      io.to(socket.roomCode).emit('answer-judged', {
        correct,
        playerId: room.buzzedPlayer,
        playerName: player.name,
        newScore: player.score,
        allScores: Array.from(room.players.values())
      });
      
      room.buzzedPlayer = null;
      room.currentQuestion = null;
    }
  });

  // Get current room state
  socket.on('get-room-state', (callback) => {
    const room = rooms.get(socket.roomCode);
    if (room) {
      callback({
        players: Array.from(room.players.values()),
        gameState: room.gameState,
        isHost: socket.isHost
      });
    }
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    
    if (socket.roomCode) {
      const room = rooms.get(socket.roomCode);
      if (room) {
        if (socket.isHost) {
          // Host left, end the game
          io.to(socket.roomCode).emit('host-left');
          rooms.delete(socket.roomCode);
        } else {
          // Player left
          room.players.delete(socket.id);
          io.to(socket.roomCode).emit('player-left', {
            players: Array.from(room.players.values())
          });
        }
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});