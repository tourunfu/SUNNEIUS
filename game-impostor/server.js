const path = require('path');
const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);

app.use(express.static(path.join(__dirname, '../public')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../public', 'index.html'));
});

let rooms = {};
let socketRoomMap = {}; // socket.id -> roomId

function generateRoomCode() {
    let code;
    do {
        code = Math.random().toString(36).substring(2, 7).toUpperCase();
    } while (rooms[code]);
    return code;
}

function broadcastPublicRooms() {
    const list = Object.keys(rooms)
        .filter(code => rooms[code].isPublic)
        .map(code => ({
            code: code,
            playerCount: Object.keys(rooms[code].players).length,
            status: Object.values(rooms[code].players).some(p => p.role !== 'spectator') ? 'Sedang Bermain' : 'Di Lobby'
        }));
    io.emit('publicRoomsUpdate', list);
}

io.on('connection', (socket) => {
    console.log('Pemain konek:', socket.id);

    // Kirim daftar room publik saat terkoneksi
    socket.on('getPublicRooms', () => {
        const list = Object.keys(rooms)
            .filter(code => rooms[code].isPublic)
            .map(code => ({
                code: code,
                playerCount: Object.keys(rooms[code].players).length,
                status: Object.values(rooms[code].players).some(p => p.role !== 'spectator') ? 'Sedang Bermain' : 'Di Lobby'
            }));
        socket.emit('publicRoomsUpdate', list);
    });

    // Handle Buat Room
    socket.on('createRoom', ({ name, isPublic }) => {
        const code = generateRoomCode();
        rooms[code] = {
            code: code,
            isPublic: !!isPublic,
            players: {},
            isMeeting: false,
            meetingVotes: {},
            meetingTimeLeft: 0,
            meetingInterval: null,
            isSabotaged: false,
            lastSabotageTime: 0,
            totalCrewmateScore: 0,
            targetWinScore: 0,
            totalTasksPerPlayer: 10
        };

        const newPlayer = {
            x: -200,
            y: 100,
            id: socket.id,
            name: name || 'Player',
            color: '#' + Math.floor(Math.random() * 16777215).toString(16),
            isAlive: true,
            killStack: 0,
            role: 'spectator',
            deathX: null,
            deathY: null,
            isVented: false
        };

        rooms[code].players[socket.id] = newPlayer;
        socketRoomMap[socket.id] = code;
        socket.join(code);

        socket.emit('roomJoined', {
            code: code,
            isPublic: rooms[code].isPublic,
            players: rooms[code].players,
            myId: socket.id
        });

        console.log(`Room dibuat: ${code} oleh ${name} (${socket.id})`);
        broadcastPublicRooms();
    });

    // Handle Join Room
    socket.on('joinRoom', ({ code, name }) => {
        const uppercaseCode = (code || '').toUpperCase();
        const room = rooms[uppercaseCode];

        if (!room) {
            socket.emit('error', 'Server tidak ditemukan! Periksa kode room.');
            return;
        }

        const newPlayer = {
            x: -200,
            y: 100,
            id: socket.id,
            name: name || 'Player',
            color: '#' + Math.floor(Math.random() * 16777215).toString(16),
            isAlive: true,
            killStack: 0,
            role: 'spectator',
            deathX: null,
            deathY: null,
            isVented: false
        };

        room.players[socket.id] = newPlayer;
        socketRoomMap[socket.id] = uppercaseCode;
        socket.join(uppercaseCode);

        // Beritahu client bahwa join berhasil
        socket.emit('roomJoined', {
            code: uppercaseCode,
            isPublic: room.isPublic,
            players: room.players,
            myId: socket.id
        });

        // Broadcast ke semua player di room
        socket.to(uppercaseCode).emit('newPlayer', newPlayer);
        socket.emit('currentPlayers', room.players);

        // Jika game sedang berjalan, pemain masuk sebagai spectator
        const isGameRunning = Object.values(room.players).some(p => p.role !== 'spectator');
        if (isGameRunning) {
            newPlayer.role = 'spectator';
            socket.emit('gameStarted', {
                players: room.players,
                targetWinScore: room.targetWinScore,
                totalTasksPerPlayer: room.totalTasksPerPlayer
            });
            socket.emit('sabotageState', room.isSabotaged);
        }

        console.log(`Player ${name} bergabung ke room: ${uppercaseCode}`);
        broadcastPublicRooms();
    });

    // Handle Leave Room (manual)
    socket.on('leaveRoom', () => {
        const roomId = socketRoomMap[socket.id];
        if (roomId && rooms[roomId]) {
            const room = rooms[roomId];
            delete room.players[socket.id];
            delete socketRoomMap[socket.id];
            socket.leave(roomId);

            io.to(roomId).emit('playerDisconnected', socket.id);

            if (Object.keys(room.players).length === 0) {
                if (room.meetingInterval) {
                    clearInterval(room.meetingInterval);
                }
                delete rooms[roomId];
            } else {
                checkWinCondition(roomId);
            }

            socket.emit('leftRoom');
            console.log(`Player meninggalkan room: ${roomId}`);
            broadcastPublicRooms();
        }
    });

    // Handle set name
    socket.on('setPlayerName', (name) => {
        const roomId = socketRoomMap[socket.id];
        if (roomId && rooms[roomId] && rooms[roomId].players[socket.id]) {
            rooms[roomId].players[socket.id].name = name || 'Player';
            io.to(roomId).emit('playerMoved', rooms[roomId].players[socket.id]);
        }
    });

    // Handle pergerakan
    socket.on('playerMovement', (movementData) => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (room.isMeeting) return;
        if (room.players[socket.id] && room.players[socket.id].isAlive) {
            room.players[socket.id].x = movementData.x;
            room.players[socket.id].y = movementData.y;
            room.players[socket.id].angle = movementData.angle || 0;
            room.players[socket.id].isVented = movementData.isVented || false;
            socket.broadcast.to(roomId).emit('playerMoved', room.players[socket.id]);
        }
    });

    // Handle game start
    socket.on('startGame', () => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        const ids = Object.keys(room.players);
        if (ids.length < 2) {
            socket.emit('error', 'Butuh minimal 2 pemain!');
            return;
        }

        const numImpostors = Math.max(1, Math.floor(ids.length / 5));
        const shuffledIds = ids.sort(() => 0.5 - Math.random());
        const impostorIds = shuffledIds.slice(0, numImpostors);

        const totalCrewmates = ids.length - impostorIds.length;
        const totalTasksPerPlayer = ids.length > 10 ? 15 : 10; 
        room.targetWinScore = totalCrewmates * totalTasksPerPlayer;
        room.totalCrewmateScore = 0;
        room.totalTasksPerPlayer = totalTasksPerPlayer;

        ids.forEach(id => {
            room.players[id].role = impostorIds.includes(id) ? 'impostor' : 'crewmate';
            room.players[id].isAlive = true;
            room.players[id].killStack = 0;
        });

        console.log(`Game Dimulai di Room ${roomId}! Pemain: ${ids.length}, Impostor: ${numImpostors}`);

        io.to(roomId).emit('gameStarted', { players: room.players, targetWinScore: room.targetWinScore, totalTasksPerPlayer });
        io.to(roomId).emit('scoreUpdate', room.totalCrewmateScore, room.targetWinScore);
        broadcastPublicRooms();
    });

    // Handle Kuis Selesai
    socket.on('quizCompleted', () => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        let p = room.players[socket.id];
        if (p && p.isAlive) {
            if (p.role === 'impostor') {
                p.killStack += 1;
                console.log(`Impostor ${socket.id} di Room ${roomId} punya stack: ${p.killStack}`);
                io.to(roomId).emit('playerMoved', p);
            } else {
                console.log(`Crewmate ${socket.id} di Room ${roomId} menyelesaikan tugas!`);
                room.totalCrewmateScore += 1;
                io.to(roomId).emit('scoreUpdate', room.totalCrewmateScore, room.targetWinScore);

                if (room.targetWinScore > 0 && room.totalCrewmateScore >= room.targetWinScore) {
                    io.to(roomId).emit('gameOver', {
                        winner: 'CREWMATES',
                        reason: 'Semua tugas telah selesai!'
                    });
                    resetGame(roomId);
                }
            }
        }
    });

    function resetGame(roomId) {
        const room = rooms[roomId];
        if (!room) return;
        room.totalCrewmateScore = 0;
        room.targetWinScore = 0;
        room.isSabotaged = false;
        room.lastSabotageTime = 0;
        room.isMeeting = false;
        room.meetingVotes = {};
        clearInterval(room.meetingInterval);
        room.meetingInterval = null;
        room.meetingTimeLeft = 0;
        Object.keys(room.players).forEach(id => {
            room.players[id].role = 'spectator';
            room.players[id].killStack = 0;
            room.players[id].isAlive = true;
            room.players[id].hasVoted = false;
            room.players[id].deathX = null;
            room.players[id].deathY = null;
            room.players[id].isVented = false;
        });
        io.to(roomId).emit('sabotageState', room.isSabotaged);
        io.to(roomId).emit('gameStarted', { players: room.players, targetWinScore: 0, totalTasksPerPlayer: 0 });
        io.to(roomId).emit('scoreUpdate', 0, 0);
        broadcastPublicRooms();
    }

    // Handle Kill
    socket.on('requestKill', () => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (room.isMeeting) return;

        const killer = room.players[socket.id];
        const currentTime = Date.now();
        const cooldownTime = 10000;

        if (killer.lastKillTime && (currentTime - killer.lastKillTime < cooldownTime)) {
            const sisaWaktu = Math.ceil((cooldownTime - (currentTime - killer.lastKillTime)) / 1000);
            socket.emit('error', `Sabar! Tunggu ${sisaWaktu} detik lagi.`);
            return;
        }

        if (killer && killer.role === 'impostor' && killer.isAlive && killer.killStack >= 1) {
            let targetTerdekat = null;
            let jarakTerpendek = 60; // Jarak maksimal untuk bisa membunuh (pixel)

            Object.keys(room.players).forEach(targetId => {
                if (targetId !== socket.id) {
                    const target = room.players[targetId];
                    if (target.isAlive) {
                        const dist = Math.hypot(killer.x - target.x, killer.y - target.y);
                        if (dist < jarakTerpendek) {
                            targetTerdekat = targetId;
                            jarakTerpendek = dist;
                        }
                    }
                }
            });

            if (targetTerdekat) {
                room.players[targetTerdekat].isAlive = false;
                room.players[targetTerdekat].deathX = room.players[targetTerdekat].x;
                room.players[targetTerdekat].deathY = room.players[targetTerdekat].y;
                room.players[socket.id].killStack -= 1;
                killer.lastKillTime = currentTime;

                io.to(roomId).emit('playerKilled', targetTerdekat);
                io.to(roomId).emit('currentPlayers', room.players);
                io.to(roomId).emit('playerMoved', killer);

                console.log(`Kill berhasil! Sisa stack Impostor: ${room.players[socket.id].killStack}`);
                checkWinCondition(roomId);
            }
        }
    });

    function checkWinCondition(roomId) {
        const room = rooms[roomId];
        if (!room) return;
        const playersArr = Object.values(room.players);
        const aliveCrewmates = playersArr.filter(p => p.role === 'crewmate' && p.isAlive).length;
        const aliveImpostors = playersArr.filter(p => p.role === 'impostor' && p.isAlive).length;
        
        const hasStarted = playersArr.some(p => p.role !== 'spectator');
        if (!hasStarted) return;

        if (aliveImpostors > 0 && aliveCrewmates <= aliveImpostors) {
            io.to(roomId).emit('gameOver', {
                winner: 'IMPOSTORS',
                reason: 'Crewmate habis dibantai / divote!'
            });
            resetGame(roomId);
        } else if (hasStarted && aliveImpostors === 0) {
            io.to(roomId).emit('gameOver', {
                winner: 'CREWMATES',
                reason: 'Semua Impostor berhasil dibuang!'
            });
            resetGame(roomId);
        }
    }

    // Handle Emergency Meeting
    socket.on('emergencyMeeting', () => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (room.isMeeting) return;

        room.isMeeting = true;
        room.meetingVotes = {};
        room.meetingTimeLeft = 60;

        const ids = Object.keys(room.players);
        const radius = 60;
        ids.forEach((id, index) => {
            if (room.players[id].isAlive) {
                const angle = (index / ids.length) * Math.PI * 2;
                room.players[id].x = 200 + Math.cos(angle) * radius - 15;
                room.players[id].y = 100 + Math.sin(angle) * radius - 15;
            }
            room.players[id].hasVoted = false;
            room.players[id].deathX = null;
            room.players[id].deathY = null;
        });

        io.to(roomId).emit('discussionStarted', { players: room.players, time: room.meetingTimeLeft });

        clearInterval(room.meetingInterval);
        room.meetingInterval = setInterval(() => {
            if (!rooms[roomId]) {
                clearInterval(room.meetingInterval);
                return;
            }
            room.meetingTimeLeft--;
            io.to(roomId).emit('meetingTick', room.meetingTimeLeft);

            if (room.meetingTimeLeft <= 0) {
                endMeeting(roomId);
            }
        }, 1000);
    });

    socket.on('submitVote', (targetId) => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (!room.isMeeting || room.players[socket.id].hasVoted || !room.players[socket.id].isAlive) return;

        room.players[socket.id].hasVoted = true;
        room.meetingVotes[socket.id] = targetId;

        io.to(roomId).emit('voteCast', { voterId: socket.id, targetId: targetId });

        const alivePlayers = Object.values(room.players).filter(p => p.isAlive);
        const allVoted = alivePlayers.every(p => p.hasVoted);

        if (allVoted && room.meetingTimeLeft > 10) {
            room.meetingTimeLeft = 10;
            io.to(roomId).emit('meetingTick', room.meetingTimeLeft);
        }
    });

    socket.on('meetingChat', (msg) => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (!room.isMeeting) return;
        const p = room.players[socket.id];
        if (p) {
            io.to(roomId).emit('meetingChat', { senderId: socket.id, senderName: p.name, color: p.color, text: msg, isAlive: p.isAlive });
        }
    });

    function endMeeting(roomId) {
        const room = rooms[roomId];
        if (!room) return;
        clearInterval(room.meetingInterval);
        room.meetingInterval = null;
        room.isMeeting = false;

        const voteCounts = {};
        let maxVotes = 0;
        let ejectedId = null;
        let isTie = false;

        Object.values(room.meetingVotes).forEach(votedFor => {
            if (!voteCounts[votedFor]) voteCounts[votedFor] = 0;
            voteCounts[votedFor]++;
            
            if (voteCounts[votedFor] > maxVotes) {
                maxVotes = voteCounts[votedFor];
                ejectedId = votedFor;
                isTie = false;
            } else if (voteCounts[votedFor] === maxVotes) {
                isTie = true;
            }
        });

        let resultMessage = "Tidak ada yang dikeluarkan. (Skip / Seri)";

        if (ejectedId && ejectedId !== 'skip' && !isTie) {
            if (room.players[ejectedId]) {
                room.players[ejectedId].isAlive = false;
                const isImpostor = room.players[ejectedId].role === 'impostor';
                resultMessage = `${room.players[ejectedId].name} ${isImpostor ? 'adalah' : 'bukan'} Impostor.`;
            }
        } else if (ejectedId === 'skip') {
            resultMessage = "Sebagian besar memilih Skip. Tidak ada yang dikeluarkan.";
        }

        io.to(roomId).emit('discussionEnded', { ejectedId, resultMessage, votes: room.meetingVotes, players: room.players });
        
        setTimeout(() => {
            if (rooms[roomId] && !rooms[roomId].isMeeting) checkWinCondition(roomId);
        }, 3000);
    }

    // Handle Sabotase
    socket.on('triggerSabotage', () => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        const currentTime = Date.now();
        const sabotageCooldown = 120000;

        if (currentTime - room.lastSabotageTime < sabotageCooldown) {
            const sisaWaktu = Math.ceil((sabotageCooldown - (currentTime - room.lastSabotageTime)) / 1000);
            socket.emit('error', `Sabotase masih cooldown! Tunggu ${sisaWaktu} detik lagi.`);
            return;
        }

        if (!room.isSabotaged && !room.isMeeting && room.players[socket.id] && room.players[socket.id].role === 'impostor') {
            room.isSabotaged = true;
            room.lastSabotageTime = currentTime;
            io.to(roomId).emit('sabotageState', room.isSabotaged);
            console.log(`Sabotase diaktifkan di Room ${roomId} oleh: ${socket.id}`);
        }
    });

    socket.on('fixSabotage', () => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (room.isSabotaged && room.players[socket.id] && room.players[socket.id].isAlive) {
            room.isSabotaged = false;
            io.to(roomId).emit('sabotageState', room.isSabotaged);
            console.log(`Sabotase diperbaiki di Room ${roomId} oleh: ${socket.id}`);
        }
    });

    // --- WebRTC Signaling for Voice Chat ---
    socket.on('voice-signal', (data) => {
        const roomId = socketRoomMap[socket.id];
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];
        if (room.players[data.targetId]) {
            io.to(data.targetId).emit('voice-signal', {
                senderId: socket.id,
                signal: data.signal
            });
        }
    });

    socket.on('disconnect', () => {
        console.log('Pemain keluar:', socket.id);
        const roomId = socketRoomMap[socket.id];
        if (roomId && rooms[roomId]) {
            const room = rooms[roomId];
            delete room.players[socket.id];
            delete socketRoomMap[socket.id];
            io.to(roomId).emit('playerDisconnected', socket.id);

            if (Object.keys(room.players).length === 0) {
                if (room.meetingInterval) {
                    clearInterval(room.meetingInterval);
                }
                delete rooms[roomId];
            } else {
                checkWinCondition(roomId);
            }
            broadcastPublicRooms();
        }
    });
});

http.listen(3000, () => {
    console.log('Server jalan di http://localhost:3000');
});