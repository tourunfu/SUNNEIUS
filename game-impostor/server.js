const path = require('path');
const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);

app.use(express.static(path.join(__dirname, '../public')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../public', 'index.html'));
});

let players = {};
let isMeeting = false;
let meetingVotes = {};
let meetingTimeLeft = 0;
let meetingInterval = null;
let isSabotaged = false;
let lastSabotageTime = 0;

io.on('connection', (socket) => {
    console.log('Pemain konek:', socket.id);

    // Buat data player baru saat ada yang masuk
    players[socket.id] = {
        x: -200,
        y: 100,
        id: socket.id,
        name: 'Player',
        color: '#' + Math.floor(Math.random() * 16777215).toString(16), // Warna random
        isAlive: true,
        killStack: 0,
        role: 'spectator',
        deathX: null,
        deathY: null
    };

    // Kirim data semua player yang sudah ada ke player baru
    socket.emit('currentPlayers', players);

    socket.broadcast.emit('newPlayer', players[socket.id]);

    // Handle set name
    socket.on('setPlayerName', (name) => {
        if (players[socket.id]) {
            players[socket.id].name = name || 'Player';
            io.emit('playerMoved', players[socket.id]); // Update for everyone
        }
    });

    // Handle pergerakan
    socket.on('playerMovement', (movementData) => {
        if (isMeeting) return;
        if (players[socket.id] && players[socket.id].isAlive) {
            players[socket.id].x = movementData.x;
            players[socket.id].y = movementData.y;
            players[socket.id].angle = movementData.angle || 0;
            // Kirim pergerakan ke semua pemain lain
            socket.broadcast.emit('playerMoved', players[socket.id]);
        }
    });

    // Handle game start
    let totalCrewmateScore = 0;
    let targetWinScore = 0; // Biarkan 0 dulu
    socket.on('startGame', () => {
        const ids = Object.keys(players);
        if (ids.length < 2) {
            socket.emit('error', 'Butuh minimal 2 pemain!');
            return;
        }

        // --- LOGIKA KELIPATAN IMPOSTOR ---
        // Setiap 5 pemain, ada 1 Impostor. 
        // Math.max(1, ...) memastikan minimal ada 1 Impostor meski pemain cuma 2.
        const numImpostors = Math.max(1, Math.floor(ids.length / 5));

        // Acak urutan ID pemain agar adil
        const shuffledIds = ids.sort(() => 0.5 - Math.random());

        // Ambil sejumlah pemain dari depan hasil acakan untuk jadi Impostor
        const impostorIds = shuffledIds.slice(0, numImpostors);

        // Hitung jumlah Crewmate untuk WIN_SCORE (Total pemain - jumlah Impostor)
        const totalCrewmates = ids.length - impostorIds.length;
        const totalTasksPerPlayer = ids.length > 10 ? 15 : 10; 
        targetWinScore = totalCrewmates * totalTasksPerPlayer;
        totalCrewmateScore = 0;

        ids.forEach(id => {
            // Cek apakah ID ini masuk dalam daftar Impostor
            players[id].role = impostorIds.includes(id) ? 'impostor' : 'crewmate';
            players[id].isAlive = true;
            players[id].killStack = 0;
        });

        console.log(`Game Dimulai! Pemain: ${ids.length}, Impostor: ${numImpostors}`);

        io.emit('gameStarted', { players, targetWinScore, totalTasksPerPlayer });
        io.emit('scoreUpdate', totalCrewmateScore, targetWinScore);
    });

    // Handle Kuis Selesai
    socket.on('quizCompleted', () => {
        let p = players[socket.id];
        if (p && p.isAlive) {
            if (p.role === 'impostor') {
                // Impostor dapat 1 kill stack setiap kali kuis selesai
                p.killStack += 1;
                console.log(`Impostor ${socket.id} punya stack: ${p.killStack}`);
                // Update ke pemain itu saja (atau semua untuk sinkronisasi)
                io.emit('playerMoved', p);

            } else {
                // Crewmate menyelesaikan tugas
                console.log(`Crewmate ${socket.id} menyelesaikan tugas!`);
                totalCrewmateScore += 1;
                io.emit('scoreUpdate', totalCrewmateScore, targetWinScore);

                if (targetWinScore > 0 && totalCrewmateScore >= targetWinScore) {
                    io.emit('gameOver', {
                        winner: 'CREWMATES',
                        reason: 'Semua tugas telah selesai!'
                    });
                    resetGame();
                }
            }
        }
    });

    function resetGame() {
        totalCrewmateScore = 0;
        targetWinScore = 0;
        isSabotaged = false;
        lastSabotageTime = 0;
        isMeeting = false;
        meetingVotes = {};
        clearInterval(meetingInterval);
        meetingTimeLeft = 0;
        Object.keys(players).forEach(id => {
            players[id].role = 'spectator';
            players[id].killStack = 0;
            players[id].isAlive = true;
            players[id].hasVoted = false;
            players[id].deathX = null;
            players[id].deathY = null;
        });
        io.emit('sabotageState', isSabotaged);
        io.emit('gameStarted', { players: players, targetWinScore: 0, totalTasksPerPlayer: 0 });
        io.emit('scoreUpdate', 0, 0);
    }

    // Handle Kill
    socket.on('requestKill', () => {
        if (isMeeting) return;

        const killer = players[socket.id];
        const currentTime = Date.now();
        const cooldownTime = 10000;

        if (killer.lastKillTime && (currentTime - killer.lastKillTime < cooldownTime)) {
            const sisaWaktu = Math.ceil((cooldownTime - (currentTime - killer.lastKillTime)) / 1000);
            socket.emit('error', `Sabar! Tunggu ${sisaWaktu} detik lagi.`);
            return;
        }

        // Cek: Harus Impostor, Harus Hidup, dan Stack HARUS minimal 1
        if (killer && killer.role === 'impostor' && killer.isAlive && killer.killStack >= 1) {

            let targetTerdekat = null;
            let jarakTerpendek = 60; // Jarak maksimal untuk bisa membunuh (pixel)

            Object.keys(players).forEach(targetId => {
                // Jangan bunuh diri sendiri dan jangan bunuh sesama Impostor (opsional)
                if (targetId !== socket.id) {
                    const target = players[targetId];

                    if (target.isAlive) {
                        const dist = Math.hypot(killer.x - target.x, killer.y - target.y);

                        if (dist < jarakTerpendek) {
                            targetTerdekat = targetId;
                            jarakTerpendek = dist;
                        }
                    }
                }
            });

            // Jika ada target yang masuk jangkauan
            if (targetTerdekat) {
                players[targetTerdekat].isAlive = false; // Target mati
                players[targetTerdekat].deathX = players[targetTerdekat].x;
                players[targetTerdekat].deathY = players[targetTerdekat].y;
                players[socket.id].killStack -= 1; // Kurangi 1 stack saja!
                killer.lastKillTime = currentTime;

                // Beritahu semua orang siapa yang mati
                io.emit('playerKilled', targetTerdekat);
                io.emit('currentPlayers', players); // Update deathX/deathY

                // Beritahu semua orang bahwa stack si pembunuh sudah berkurang
                io.emit('playerMoved', killer);

                console.log(`Kill berhasil! Sisa stack Impostor: ${players[socket.id].killStack}`);

                checkWinCondition();
            }
        } else {
            console.log("Kill gagal: Mungkin stack kurang atau bukan impostor");
        }
    });

    function checkWinCondition() {
        const playersArr = Object.values(players);
        const aliveCrewmates = playersArr.filter(p => p.role === 'crewmate' && p.isAlive).length;
        const aliveImpostors = playersArr.filter(p => p.role === 'impostor' && p.isAlive).length;
        
        // Hanya cek jika game sudah dimulai (ada role bukan spectator)
        const hasStarted = playersArr.some(p => p.role !== 'spectator');
        if (!hasStarted) return;

        if (aliveImpostors > 0 && aliveCrewmates <= aliveImpostors) {
            io.emit('gameOver', {
                winner: 'IMPOSTORS',
                reason: 'Crewmate habis dibantai / divote!'
            });
            resetGame();
        } else if (hasStarted && aliveImpostors === 0) {
            io.emit('gameOver', {
                winner: 'CREWMATES',
                reason: 'Semua Impostor berhasil dibuang!'
            });
            resetGame();
        }
    }


    // Handle Emergency Meeting
    socket.on('emergencyMeeting', () => {
        if (isMeeting) return; // Cegah spam meeting

        isMeeting = true;
        meetingVotes = {};
        meetingTimeLeft = 60; // 60 detik

        // Tarik semua posisi player mengelilingi meja tengah
        const ids = Object.keys(players);
        const radius = 60; // Jari-jari lingkaran mengelilingi meja
        ids.forEach((id, index) => {
            if (players[id].isAlive) {
                const angle = (index / ids.length) * Math.PI * 2;
                players[id].x = 200 + Math.cos(angle) * radius - 15; // -15 untuk paskan kotak 30px
                players[id].y = 100 + Math.sin(angle) * radius - 15;
            }
            players[id].hasVoted = false; // Reset status vote
            players[id].deathX = null; // Hapus mayat setelah di-report
            players[id].deathY = null;
        });

        // Kirim sinyal ke semua client
        io.emit('discussionStarted', { players, time: meetingTimeLeft });

        clearInterval(meetingInterval);
        meetingInterval = setInterval(() => {
            meetingTimeLeft--;
            io.emit('meetingTick', meetingTimeLeft);

            if (meetingTimeLeft <= 0) {
                endMeeting();
            }
        }, 1000);
    });

    socket.on('submitVote', (targetId) => {
        if (!isMeeting || players[socket.id].hasVoted || !players[socket.id].isAlive) return;

        players[socket.id].hasVoted = true;
        meetingVotes[socket.id] = targetId; // targetId bisa ID player lain atau 'skip'

        io.emit('voteCast', { voterId: socket.id, targetId: targetId });

        // Cek apakah semua player yang hidup sudah vote
        const alivePlayers = Object.values(players).filter(p => p.isAlive);
        const allVoted = alivePlayers.every(p => p.hasVoted);

        if (allVoted && meetingTimeLeft > 10) {
            meetingTimeLeft = 10;
            io.emit('meetingTick', meetingTimeLeft);
        }
    });

    socket.on('meetingChat', (msg) => {
        if (!isMeeting) return;
        const p = players[socket.id];
        if (p) {
            io.emit('meetingChat', { senderId: socket.id, senderName: p.name, color: p.color, text: msg, isAlive: p.isAlive });
        }
    });

    function endMeeting() {
        clearInterval(meetingInterval);
        isMeeting = false;

        // Hitung vote
        const voteCounts = {};
        let maxVotes = 0;
        let ejectedId = null;
        let isTie = false;

        Object.values(meetingVotes).forEach(votedFor => {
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
            if (players[ejectedId]) {
                players[ejectedId].isAlive = false;
                const isImpostor = players[ejectedId].role === 'impostor';
                resultMessage = `${players[ejectedId].name} ${isImpostor ? 'adalah' : 'bukan'} Impostor.`;
            }
        } else if (ejectedId === 'skip') {
            resultMessage = "Sebagian besar memilih Skip. Tidak ada yang dikeluarkan.";
        }

        io.emit('discussionEnded', { ejectedId, resultMessage, votes: meetingVotes, players });
        
        // Cek kondisi menang jika ada yang terbuang
        setTimeout(() => {
            if (!isMeeting) checkWinCondition();
        }, 3000);
    }

    // Handle Sabotase
    socket.on('triggerSabotage', () => {
        const currentTime = Date.now();
        const sabotageCooldown = 120000; // 2 menit = 120.000 ms

        if (currentTime - lastSabotageTime < sabotageCooldown) {
            const sisaWaktu = Math.ceil((sabotageCooldown - (currentTime - lastSabotageTime)) / 1000);
            socket.emit('error', `Sabotase masih cooldown! Tunggu ${sisaWaktu} detik lagi.`);
            return;
        }

        if (!isSabotaged && !isMeeting && players[socket.id] && players[socket.id].role === 'impostor') {
            isSabotaged = true;
            lastSabotageTime = currentTime; // Update waktu terakhir sabotase
            io.emit('sabotageState', isSabotaged);
            console.log("Sabotase diaktifkan oleh: " + socket.id);
        }
    });

    socket.on('fixSabotage', () => {
        if (isSabotaged && players[socket.id] && players[socket.id].isAlive) {
            isSabotaged = false;
            io.emit('sabotageState', isSabotaged);
            console.log("Sabotase diperbaiki oleh: " + socket.id);
        }
    });

    // --- WebRTC Signaling for Voice Chat ---
    socket.on('voice-signal', (data) => {
        // data contains: { targetId, signal, senderId }
        if (players[data.targetId]) {
            io.to(data.targetId).emit('voice-signal', {
                senderId: socket.id,
                signal: data.signal
            });
        }
    });

    socket.on('disconnect', () => {
        console.log('Pemain keluar:', socket.id);
        delete players[socket.id];
        io.emit('playerDisconnected', socket.id);
    });
});

http.listen(3000, () => {
    console.log('Server jalan di http://localhost:3000');
});