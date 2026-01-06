import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import { GoogleGenAI } from '@google/genai';

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// --- GEMINI SETUP ---
const GEMINI_API_KEY = "AIzaSyDLH9NYuoEG4oryu2fqeEDuWTd8CYZhES0";
const ai = new GoogleGenAI({ vertexai: false, apiKey: GEMINI_API_KEY });

let players = {};
let questions = [];
let currentRound = null;
let adminId = null;
let timers = { buzzer: null, answer: null };

app.use(express.static('public'));

io.on('connection', (socket) => {
    if (!adminId) adminId = socket.id;

    socket.on('join', (name) => {
        players[socket.id] = { id: socket.id, name, team: null };
        io.emit('playerCount', Object.keys(players).length);
        io.to(adminId).emit('adminLog', `${name} joined.`);
    });

    socket.on('adminRun', () => {
        let ids = Object.keys(players);
        if (ids.length < 2) return;
        ids.sort(() => Math.random() - 0.5);
        ids.forEach((id, i) => players[id].team = (i % 2) + 1);
        io.emit('gameStart', players);
    });

    socket.on('submitQuestion', (text) => {
        questions.push({ text, authorId: socket.id, team: players[socket.id].team });
        io.to(adminId).emit('adminLog', `Question from ${players[socket.id].name}`);
        if (questions.length === Object.keys(players).length) startNextRound();
    });

    socket.on('buzzer', () => {
        if (currentRound && !currentRound.winnerId && players[socket.id].team !== currentRound.qTeam) {
            clearTimeout(timers.buzzer);
            currentRound.winnerId = socket.id;
            io.emit('buzzerWinner', { name: players[socket.id].name, id: socket.id });
            io.to(adminId).emit('adminLog', `${players[socket.id].name} buzzed!`);
        }
    });

    socket.on('submitAnswer', (answer) => {
        if (socket.id === currentRound.winnerId) {
            currentRound.submittedAnswer = answer;
            io.emit('showAnswerForRating', { 
                answer: answer, 
                askerTeam: currentRound.qTeam,
                answererName: players[socket.id].name
            });
            fetchGeminiRating(currentRound.q, answer);
        }
    });

    socket.on('submitRating', (val) => {
        currentRound.ratings.push(parseInt(val));
        let avg = currentRound.ratings.reduce((a, b) => a + b, 0) / currentRound.ratings.length;
        io.emit('updateAvgRating', avg.toFixed(1));

        if (currentRound.geminiData) {
            io.emit('geminiResult', currentRound.geminiData);
        }
    });

    socket.on('nextRoundTrigger', () => startNextRound());
});

async function fetchGeminiRating(q, a) {
    try {
        const response = await ai.models.generateContent({
            model: 'gemini-2.0-flash',
            contents: `Rate this answer 1-5 and provide a correction. Q: ${q} A: ${a}`,
        });
        
        currentRound.geminiData = response.text;
    } catch (e) { 
        console.log(e);
        currentRound.geminiData = "AI Rating failed to load."; 
    }
}

function startNextRound() {
    if (questions.length === 0) return io.emit('gameOver');
    const q = questions.shift();
    
    // Reset round data completely
    currentRound = { 
        q: q.text, qTeam: q.team, winnerId: null, 
        ratings: [], geminiData: null, submittedAnswer: null 
    };
    
    io.emit('newQuestion', { text: q.text, askerTeam: q.team });

    // 10 Second Buzzer Timeout
    timers.buzzer = setTimeout(() => {
        if (!currentRound.winnerId) {
            const potential = Object.values(players).filter(p => p.team !== q.team);
            const picked = potential[Math.floor(Math.random() * potential.length)];
            currentRound.winnerId = picked.id;
            io.emit('buzzerWinner', { name: picked.name, id: picked.id, forced: true });
        }
    }, 10000);
}

server.listen(3000, '0.0.0.0', () => console.log('Server live on port 3000'));
