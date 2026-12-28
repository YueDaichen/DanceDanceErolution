/*
 * DanceDanceErolution community backend
 * Zero external dependencies. Node.js 18+ recommended.
 *
 * Start: node DanceDanceErolution.js
 * Optional: PORT=8787 HOST=0.0.0.0 node DanceDanceErolution.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const LEVELS_FILE = path.join(DATA_DIR, 'levels.json');
const ANTICHEAT_FILE = path.join(DATA_DIR, 'anticheat.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SOCIAL_FILE = path.join(DATA_DIR, 'social.json');
const MAX_BODY_BYTES = Number(process.env.DDE_MAX_BODY_MB || 250) * 1024 * 1024;
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

fs.mkdirSync(AUDIO_DIR, { recursive: true });

const DEFAULT_DIFFICULTY = {
  EZ: { name: 'EZ', desc: '入门难度。音符稀疏，空档较多，适合熟悉节奏、判定和长按操作。' },
  HD: { name: 'HD', desc: '普通难度。Tap、Hold、Drag 开始成组出现，需要稳定的节奏判断。' },
  IN: { name: 'IN', desc: '进阶难度。密度、多押和连续组合明显增加，需要更高的手速与准度。' },
  AT: { name: 'AT', desc: '极限难度。仅保留合理的高密度组合，不使用无意义的堆叠和卡顿型谱面。' }
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

let levels = readJson(LEVELS_FILE, []);
if (!Array.isArray(levels)) levels = [];
let antiCheatReports = readJson(ANTICHEAT_FILE, []);
if (!Array.isArray(antiCheatReports)) antiCheatReports = [];
let users = readJson(USERS_FILE, []);
if (!Array.isArray(users)) users = [];
let sessions = readJson(SESSIONS_FILE, {});
if (!sessions || typeof sessions !== 'object') sessions = {};
let social = readJson(SOCIAL_FILE, { requests: [], friendships: [], messages: [], battles: [], battleRooms: [], matchmaking: [] });
if (!social || typeof social !== 'object') social = { requests: [], friendships: [], messages: [], battles: [], battleRooms: [], matchmaking: [] };
['requests', 'friendships', 'messages', 'battles', 'battleRooms', 'matchmaking'].forEach(key => {
  if (!Array.isArray(social[key])) social[key] = [];
});

function saveLevels() {
  writeJsonAtomic(LEVELS_FILE, levels);
}

function saveAntiCheat() {
  writeJsonAtomic(ANTICHEAT_FILE, antiCheatReports.slice(-5000));
}

function saveUsers() {
  writeJsonAtomic(USERS_FILE, users);
}

function saveSessions() {
  writeJsonAtomic(SESSIONS_FILE, sessions);
}

function saveSocial() {
  writeJsonAtomic(SOCIAL_FILE, social);
}

function normalizeRank(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1500, Math.round(n))) : 0;
}

function ensureRank(user) {
  user.rankPoints = normalizeRank(user.rankPoints);
  user.wins = Math.max(0, Number(user.wins) || 0);
  user.losses = Math.max(0, Number(user.losses) || 0);
  user.battles = Math.max(0, Number(user.battles) || 0);
  return user;
}

function friendshipBetween(a, b) {
  return social.friendships.find(item =>
    (item.userA === a && item.userB === b) || (item.userA === b && item.userB === a)
  );
}

function friendPublic(user) {
  const rank = ensureRank(user);
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    rankPoints: rank.rankPoints,
    wins: rank.wins,
    losses: rank.losses,
    battles: rank.battles
  };
}

function messagePublic(message, viewerId) {
  return {
    id: message.id,
    fromId: message.fromId,
    toId: message.toId,
    text: message.text,
    time: message.time,
    mine: message.fromId === viewerId
  };
}

function battleRoomPublic(room, viewerId) {
  const role = room.challengerId === viewerId ? 'challenger' : room.opponentId === viewerId ? 'opponent' : null;
  const otherId = role === 'challenger' ? room.opponentId : room.challengerId;
  const other = users.find(user => user.id === otherId);
  const own = role === 'challenger' ? room.challenger : room.opponent;
  const opponent = role === 'challenger' ? room.opponent : room.challenger;
  return {
    id: room.id,
    role,
    status: room.status,
    levelId: room.levelId,
    levelName: room.levelName,
    diff: room.diff,
    levelSnapshot: room.levelSnapshot || null,
    createdAt: room.createdAt,
    acceptedAt: room.acceptedAt || null,
    startedAt: room.startedAt || null,
    finishedAt: room.finishedAt || null,
    opponent: other ? publicUser(other) : { id: otherId, username: '玩家', displayName: '玩家' },
    own: {
      score: cleanNumber(own?.score, 0),
      progress: Math.max(0, Math.min(1, cleanNumber(own?.progress, 0))),
      status: own?.status || 'waiting',
      updatedAt: own?.updatedAt || null
    },
    opponentState: {
      score: cleanNumber(opponent?.score, 0),
      progress: Math.max(0, Math.min(1, cleanNumber(opponent?.progress, 0))),
      status: opponent?.status || 'waiting',
      updatedAt: opponent?.updatedAt || null
    },
    result: room.result || null
  };
}

function finalizeBattleRoom(room) {
  if (room.result) return room.result;
  const challenger = users.find(user => user.id === room.challengerId);
  const opponent = users.find(user => user.id === room.opponentId);
  if (!challenger || !opponent) return null;
  ensureRank(challenger);
  ensureRank(opponent);
  const challengerScore = Math.max(0, Math.min(1000000, Math.round(cleanNumber(room.challenger?.score, 0))));
  const opponentScore = Math.max(0, Math.min(1000000, Math.round(cleanNumber(room.opponent?.score, 0))));
  const draw = challengerScore === opponentScore;
  const challengerWins = challengerScore > opponentScore;
  let challengerDelta = 0;
  if (challengerWins) challengerDelta = 100;
  else if (!draw) challengerDelta = -50;
  const opponentDelta = draw ? 0 : (challengerWins ? -50 : 100);
  challenger.rankPoints = Math.max(0, Math.min(1500, challenger.rankPoints + challengerDelta));
  opponent.rankPoints = Math.max(0, Math.min(1500, opponent.rankPoints + opponentDelta));
  challenger.battles += 1;
  opponent.battles += 1;
  if (challengerWins) challenger.wins += 1;
  else if (!draw) challenger.losses += 1;
  if (!challengerWins && !draw) opponent.wins += 1;
  else if (challengerWins) opponent.losses += 1;
  const result = {
    id: room.id,
    challengerId: room.challengerId,
    opponentId: room.opponentId,
    levelId: room.levelId,
    diff: room.diff,
    challengerScore,
    opponentScore,
    winner: draw ? 'draw' : (challengerWins ? room.challengerId : room.opponentId),
    challengerDelta,
    opponentDelta,
    challengerRank: challenger.rankPoints,
    opponentRank: opponent.rankPoints,
    time: Date.now()
  };
  room.result = result;
  room.status = 'finished';
  room.finishedAt = result.time;
  social.battles.unshift(result);
  social.battles = social.battles.slice(-2000);
  saveUsers();
  saveSocial();
  return result;
}

function eligibleMatchLevels(diffs) {
  const allowed = new Set((Array.isArray(diffs) ? diffs : []).map(item => cleanString(item, 10)).filter(Boolean));
  const result = [];
  for (const level of levels) {
    if (level.published === false || !level.audioFile || !level.charts || typeof level.charts !== 'object') continue;
    const keys = Object.keys(level.charts).filter(key => {
      if (allowed.size && !allowed.has(key)) return false;
      return Array.isArray(level.charts[key]) && level.charts[key].length > 0;
    });
    if (!keys.length) continue;
    const diff = keys[Math.floor(Math.random() * keys.length)];
    result.push({ level, diff });
  }
  return result;
}

function normalizeMatchDiffs(input) {
  const allowed = new Set(['EZ', 'HD', 'IN', 'AT', 'SP']);
  return [...new Set((Array.isArray(input) ? input : []).map(item => cleanString(item, 10)).filter(item => allowed.has(item)))];
}

function normalizeMatchCandidates(input) {
  if (!Array.isArray(input)) return [];
  const result = [];
  for (const raw of input.slice(0, 100)) {
    if (!raw || typeof raw !== 'object') continue;
    const id = cleanString(raw.id, 80);
    if (!id || raw.audioAvailable !== true || raw.official !== true) continue;
    const diffs = normalizeMatchDiffs(raw.diffs);
    for (const diff of diffs) {
      result.push({
        id,
        diff,
        name: cleanString(raw.name, 120) || '官方关卡',
        artist: cleanString(raw.artist || raw.musicArtist, 120),
        musicName: cleanString(raw.musicName || raw.name, 120),
        musicArtist: cleanString(raw.musicArtist || raw.artist, 120),
        duration: Number(raw.duration) || 0,
        bpm: Number(raw.bpm) || 0,
        official: true,
        audioAvailable: true
      });
    }
  }
  return result.slice(0, 200);
}

function commonOfficialCandidates(a, b) {
  const map = new Map();
  for (const candidate of normalizeMatchCandidates(a.candidates)) {
    map.set(candidate.id + '|' + candidate.diff, candidate);
  }
  const result = [];
  for (const candidate of normalizeMatchCandidates(b.candidates)) {
    const matched = map.get(candidate.id + '|' + candidate.diff);
    if (matched) result.push({ level: matched, diff: matched.diff, official: true });
  }
  return result;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, user) {
  if (!user || !user.salt || !user.passwordHash) return false;
  const expected = Buffer.from(user.passwordHash, 'hex');
  const actual = Buffer.from(crypto.scryptSync(String(password), user.salt, 64), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function publicUser(user) {
  const rank = ensureRank(user);
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    createdAt: user.createdAt || Date.now(),
    rankPoints: rank.rankPoints,
    wins: rank.wins,
    losses: rank.losses,
    battles: rank.battles,
    mode: 'server'
  };
}

function getAuthUser(req) {
  const header = String(req.headers.authorization || '');
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/i.exec(header);
  if (!match) return null;
  const token = match[1];
  const session = sessions[token];
  if (!session || !session.userId) return null;
  const user = users.find(item => item.id === session.userId);
  return user ? { ...publicUser(user), token } : null;
}

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = { userId: user.id, createdAt: Date.now(), lastSeen: Date.now() };
  saveSessions();
  return token;
}

function userStats(userId) {
  const owned = levels.filter(level => level.ownerId === userId);
  const published = owned.filter(level => level.published !== false);
  const comments = owned.reduce((sum, level) => sum + (Array.isArray(level.comments) ? level.comments.length : 0), 0);
  const likes = owned.reduce((sum, level) => sum + (Array.isArray(level.likes) ? level.likes.length : 0), 0);
  return { drafts: owned.length - published.length, published: published.length, comments, likes };
}

function cleanString(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function cleanCharts(charts) {
  const result = { EZ: [], HD: [], IN: [], AT: [] };
  if (!charts || typeof charts !== 'object') return result;
  for (const diff of Object.keys(result)) {
    const list = Array.isArray(charts[diff]) ? charts[diff] : [];
    result[diff] = list.slice(0, 20000).map(note => {
      if (!note || typeof note !== 'object') return null;
      const type = ['tap', 'hold', 'drag'].includes(note.type) ? note.type : 'tap';
      const out = {
        type,
        time: Math.max(0, cleanNumber(note.time, 0)),
        lane: Math.max(0, Math.min(7, Math.floor(cleanNumber(note.lane, 0))))
      };
      if (type === 'hold') {
        out.duration = Math.max(0.05, cleanNumber(note.duration, 0.5));
      }
      if (note.id !== undefined) out.id = String(note.id).slice(0, 80);
      return out;
    }).filter(Boolean);
  }
  return result;
}

function normalizeLevel(body, existing = null) {
  const now = Date.now();
  const id = cleanString(body.id || existing?.id || ('comm-' + now.toString(36) + crypto.randomBytes(3).toString('hex')), 100);
  const levelId = cleanString(body.levelId || existing?.levelId || id, 100);
  const charts = cleanCharts(body.charts || existing?.charts);
  const diffVotes = existing?.diffVotes || {
    EZ: { voters: [] }, HD: { voters: [] }, IN: { voters: [] }, AT: { voters: [] }
  };
  for (const diff of ['EZ', 'HD', 'IN', 'AT']) {
    if (!diffVotes[diff] || !Array.isArray(diffVotes[diff].voters)) diffVotes[diff] = { voters: [] };
  }
  const ratings = existing?.ratings && typeof existing.ratings === 'object' ? existing.ratings : {};
  const ratingSum = cleanNumber(existing?.ratingSum, 0);
  const ratingCount = Math.max(0, Math.floor(cleanNumber(existing?.ratingCount, 0)));
  const comments = Array.isArray(existing?.comments) ? existing.comments.slice(-500).map(comment => ({
    id: cleanString(comment?.id || ('c-' + now.toString(36) + crypto.randomBytes(3).toString('hex')), 80),
    author: cleanString(comment?.author || 'Player', 40),
    text: cleanString(comment?.text || '', 120),
    time: cleanNumber(comment?.time, now),
    likes: Array.isArray(comment?.likes) ? comment.likes.slice(0, 10000).map(id => cleanString(id, 80)) : [],
    reports: Array.isArray(comment?.reports) ? comment.reports.slice(-500).map(report => ({
      id: cleanString(report?.id || ('r-' + now.toString(36) + crypto.randomBytes(3).toString('hex')), 80),
      reason: cleanString(report?.reason || '其他', 40),
      detail: cleanString(report?.detail || '', 160),
      author: cleanString(report?.author || 'Player', 40),
      time: cleanNumber(report?.time, now)
    })) : []
  })).filter(comment => comment.text) : [];

  return {
    id,
    levelId,
    ownerId: cleanString(body.ownerId || existing?.ownerId || '', 80),
    ownerName: cleanString(body.ownerName || existing?.ownerName || '', 60),
    published: body.published === false ? false : (existing?.published !== false),
    name: cleanString(body.name || existing?.name || '未命名关卡', 80),
    artist: cleanString(body.artist || existing?.artist || 'Unknown', 60),
    author: cleanString(body.author || existing?.author || 'Unknown', 60),
    musicName: cleanString(body.musicName || existing?.musicName || '', 120),
    musicArtist: cleanString(body.musicArtist || existing?.musicArtist || '', 120),
    duration: Math.max(0, cleanNumber(body.duration ?? existing?.duration, 0)),
    bpm: Math.max(30, Math.min(300, cleanNumber(body.bpm ?? existing?.bpm, 174))),
    charts,
    audioName: cleanString(body.audioName || existing?.audioName || '', 160),
    audioFile: existing?.audioFile || '',
    difficultyDescriptions: body.difficultyDescriptions || existing?.difficultyDescriptions || DEFAULT_DIFFICULTY,
    publishedAt: cleanNumber(existing?.publishedAt, now),
    updatedAt: now,
    likes: Array.isArray(existing?.likes) ? existing.likes.slice(0, 10000) : [],
    dislikes: Array.isArray(existing?.dislikes) ? existing.dislikes.slice(0, 10000) : [],
    ratings,
    ratingSum,
    ratingCount,
    diffVotes,
    comments,
    reports: Array.isArray(existing?.reports) ? existing.reports.slice(-500) : []
  };
}

function publicLevel(level) {
  const copy = { ...level };
  delete copy.audioDataUrl;
  return copy;
}

function saveAudioFromDataUrl(level, dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return;
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) return;
  const mime = match[1] || 'audio/mpeg';
  const ext = ({
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/ogg': '.ogg',
    'audio/flac': '.flac',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/webm': '.webm'
  })[mime] || '.audio';
  const file = level.id + ext;
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > MAX_BODY_BYTES) throw new Error('audio too large');
  fs.writeFileSync(path.join(AUDIO_DIR, file), buffer);
  level.audioFile = file;
}

function findLevel(id) {
  return levels.find(item => String(item.id) === String(id) || String(item.levelId) === String(id));
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function applyAction(level, type, body) {
  const playerId = cleanString(body.playerId || 'anonymous', 80);
  const playerName = cleanString(body.playerName || 'Player', 40);
  const now = Date.now();
  const ownsLevel = !level.ownerId || !body.playerId || level.ownerId === body.playerId;

  if (type === 'publish') {
    if (!ownsLevel) throw new Error('forbidden');
    level.published = true;
  } else if (type === 'unpublish') {
    if (!ownsLevel) throw new Error('forbidden');
    level.published = false;
  } else if (type === 'like') {
    level.dislikes = level.dislikes.filter(id => id !== playerId);
    if (level.likes.includes(playerId)) level.likes = level.likes.filter(id => id !== playerId);
    else level.likes.push(playerId);
  } else if (type === 'dislike') {
    level.likes = level.likes.filter(id => id !== playerId);
    if (level.dislikes.includes(playerId)) level.dislikes = level.dislikes.filter(id => id !== playerId);
    else level.dislikes.push(playerId);
  } else if (type === 'rate') {
    const star = Math.max(1, Math.min(5, Math.floor(cleanNumber(body.star, 0))));
    if (!star) throw new Error('invalid star');
    const old = Number(level.ratings[playerId] || 0);
    level.ratingSum = cleanNumber(level.ratingSum, 0) + star - old;
    if (!old) level.ratingCount = Math.max(0, cleanNumber(level.ratingCount, 0) + 1);
    level.ratings[playerId] = star;
  } else if (type === 'difficulty') {
    const diff = cleanString(body.diff, 4).toUpperCase();
    if (!['EZ', 'HD', 'IN', 'AT'].includes(diff)) throw new Error('invalid difficulty');
    if (!level.diffVotes[diff]) level.diffVotes[diff] = { voters: [] };
    const voters = level.diffVotes[diff].voters;
    const index = voters.indexOf(playerId);
    if (index >= 0) voters.splice(index, 1);
    else voters.push(playerId);
  } else if (type === 'comment') {
    const text = cleanString(body.text, 120);
    if (!text) throw new Error('empty comment');
    const commentId = cleanString(body.commentId || ('c-' + now.toString(36) + crypto.randomBytes(3).toString('hex')), 80);
    if (!level.comments.some(comment => comment.id === commentId)) {
      level.comments.push({
        id: commentId,
        author: playerName,
        text,
        time: now,
        likes: [],
        reports: []
      });
    }
    level.comments = level.comments.slice(-500);
  } else if (type === 'comment-like') {
    const commentId = cleanString(body.commentId, 80);
    const comment = level.comments.find(item => item.id === commentId);
    if (!comment) throw new Error('comment not found');
    if (!Array.isArray(comment.likes)) comment.likes = [];
    if (comment.likes.includes(playerId)) comment.likes = comment.likes.filter(id => id !== playerId);
    else comment.likes.push(playerId);
  } else if (type === 'comment-report') {
    const commentId = cleanString(body.commentId, 80);
    const comment = level.comments.find(item => item.id === commentId);
    if (!comment) throw new Error('comment not found');
    const reason = cleanString(body.reason || '其他', 40);
    const detail = cleanString(body.detail || '', 160);
    if (!Array.isArray(comment.reports)) comment.reports = [];
    comment.reports.push({
      id: 'r-' + now.toString(36) + crypto.randomBytes(3).toString('hex'),
      reason,
      detail,
      author: playerName,
      time: now
    });
    comment.reports = comment.reports.slice(-500);
  } else if (type === 'report') {
    const reason = cleanString(body.reason || '其他', 40);
    const detail = cleanString(body.detail || '', 160);
    level.reports.push({
      id: 'r-' + now.toString(36) + crypto.randomBytes(3).toString('hex'),
      reason,
      detail,
      author: playerName,
      time: now
    });
    level.reports = level.reports.slice(-500);
  } else {
    throw new Error('unknown action');
  }
  level.updatedAt = now;
  return level;
}

function buildDdeLevel(level) {
  const data = publicLevel(level);
  delete data.audioFile;
  delete data.ratings;
  delete data.likes;
  delete data.dislikes;
  delete data.comments;
  delete data.reports;
  delete data.diffVotes;
  data.format = 'DDELV';
  data.formatVersion = 1;
  data.exportedAt = new Date().toISOString();
  data.author = level.author || level.artist || '';
  return data;
}

function sendFile(res, filePath, contentType, downloadName) {
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) {
      sendJson(res, 404, { error: 'file not found' });
      return;
    }
    const headers = {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Access-Control-Allow-Origin': '*'
    };
    if (downloadName) headers['Content-Disposition'] = 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(downloadName);
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.DDELV': 'application/x-dde-level+json'
};

function serveStatic(req, res, pathname) {
  let relative = decodeURIComponent(pathname);
  if (relative === '/') relative = '/DanceDanceErolution.html';
  const filePath = path.normalize(path.join(ROOT, relative));
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }
  if (
    filePath.startsWith(path.join(ROOT, 'data') + path.sep) ||
    filePath === path.join(ROOT, 'server.js') ||
    filePath === path.join(ROOT, 'DanceDanceErolution.js')
  ) {
    sendJson(res, 403, { error: 'private file' });
    return;
  }
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }
    sendFile(res, filePath, MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream');
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization'
    });
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, service: 'DanceDanceErolution', levels: levels.length, users: users.length, time: Date.now() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const body = await readBody(req);
      const username = cleanString(body.username, 24);
      const password = String(body.password || '');
      if (!/^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/.test(username)) return sendJson(res, 400, { error: '账户格式不正确' });
      if (password.length < 8) return sendJson(res, 400, { error: '密码至少需要 8 位' });
      if (users.some(user => user.username.toLowerCase() === username.toLowerCase())) return sendJson(res, 409, { error: '这个账户已经存在' });
      const { salt, hash } = hashPassword(password);
      const user = {
        id: 'u-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'),
        username,
        displayName: cleanString(body.displayName || username, 24) || username,
        salt,
        passwordHash: hash,
        rankPoints: 0,
        wins: 0,
        losses: 0,
        battles: 0,
        createdAt: Date.now()
      };
      users.push(user);
      saveUsers();
      const token = createSession(user);
      return sendJson(res, 201, { user: publicUser(user), token });
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readBody(req);
      const username = cleanString(body.username, 24);
      const password = String(body.password || '');
      const user = users.find(item => item.username.toLowerCase() === username.toLowerCase());
      if (!user || !verifyPassword(password, user)) return sendJson(res, 401, { error: '账户或密码不正确' });
      const token = createSession(user);
      return sendJson(res, 200, { user: publicUser(user), token });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const auth = getAuthUser(req);
      if (auth) {
        delete sessions[auth.token];
        saveSessions();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/account') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      return sendJson(res, 200, { user: publicUser(auth), stats: userStats(auth.id) });
    }

    if (req.method === 'POST' && pathname === '/api/account/profile') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const displayName = cleanString(body.displayName, 24);
      if (displayName.length < 2) return sendJson(res, 400, { error: '昵称至少需要 2 个字符' });
      const user = users.find(item => item.id === auth.id);
      if (!user) return sendJson(res, 404, { error: '账户不存在' });
      user.displayName = displayName;
      saveUsers();
      let changed = false;
      for (const level of levels) {
        if (level.ownerId === user.id && level.ownerName !== displayName) {
          level.ownerName = displayName;
          changed = true;
        }
      }
      if (changed) saveLevels();
      return sendJson(res, 200, { user: publicUser(user), stats: userStats(user.id) });
    }

    if (req.method === 'GET' && pathname === '/api/friends') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const friends = social.friendships
        .filter(item => item.userA === auth.id || item.userB === auth.id)
        .map(item => {
          const otherId = item.userA === auth.id ? item.userB : item.userA;
          const other = users.find(user => user.id === otherId);
          return other ? friendPublic(other) : null;
        })
        .filter(Boolean);
      const requests = social.requests
        .filter(item => item.toId === auth.id && item.status === 'pending')
        .map(item => {
          const from = users.find(user => user.id === item.fromId);
          return {
            id: item.id,
            username: from?.username || item.fromName || 'Player',
            displayName: from?.displayName || item.fromName || 'Player',
            message: item.message || '请求添加好友',
            time: item.time
          };
        });
      return sendJson(res, 200, { friends, requests });
    }

    if (req.method === 'POST' && pathname === '/api/friends/request') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const query = cleanString(body.username || body.friendId, 40);
      const target = users.find(user =>
        user.id === query || user.username.toLowerCase() === query.toLowerCase()
      );
      if (!target) return sendJson(res, 404, { error: '找不到该玩家' });
      if (target.id === auth.id) return sendJson(res, 400, { error: '不能添加自己为好友' });
      if (friendshipBetween(auth.id, target.id)) return sendJson(res, 409, { error: '已经是好友' });
      const existing = social.requests.find(item =>
        item.status === 'pending' &&
        ((item.fromId === auth.id && item.toId === target.id) ||
         (item.fromId === target.id && item.toId === auth.id))
      );
      if (existing) {
        if (existing.toId === auth.id) {
          return sendJson(res, 200, { status: 'incoming', requestId: existing.id });
        }
        return sendJson(res, 200, { status: 'pending', requestId: existing.id });
      }
      const request = {
        id: 'fr-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'),
        fromId: auth.id,
        fromName: auth.displayName,
        toId: target.id,
        toName: target.displayName,
        message: cleanString(body.message || '请求添加好友', 120),
        time: Date.now(),
        status: 'pending'
      };
      social.requests.push(request);
      saveSocial();
      return sendJson(res, 201, { status: 'pending', requestId: request.id });
    }

    const friendRequestMatch = /^\/api\/friends\/requests\/([^/]+)\/(accept|decline)$/.exec(pathname);
    if (req.method === 'POST' && friendRequestMatch) {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const request = social.requests.find(item => item.id === decodeURIComponent(friendRequestMatch[1]));
      if (!request || request.toId !== auth.id || request.status !== 'pending') {
        return sendJson(res, 404, { error: '申请不存在' });
      }
      if (friendRequestMatch[2] === 'accept') {
        if (!friendshipBetween(request.fromId, request.toId)) {
          social.friendships.push({
            id: 'fs-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'),
            userA: request.fromId,
            userB: request.toId,
            createdAt: Date.now()
          });
        }
        request.status = 'accepted';
      } else {
        request.status = 'declined';
      }
      saveSocial();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/friends/remove') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const friendId = cleanString(body.friendId, 80);
      social.friendships = social.friendships.filter(item =>
        !((item.userA === auth.id && item.userB === friendId) ||
          (item.userB === auth.id && item.userA === friendId))
      );
      saveSocial();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/friends/messages') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const friendId = cleanString(url.searchParams.get('friendId'), 80);
      if (!friendshipBetween(auth.id, friendId)) return sendJson(res, 403, { error: '不是好友' });
      const messages = social.messages
        .filter(item =>
          (item.fromId === auth.id && item.toId === friendId) ||
          (item.fromId === friendId && item.toId === auth.id)
        )
        .slice(-300)
        .map(item => messagePublic(item, auth.id));
      return sendJson(res, 200, { messages });
    }

    if (req.method === 'POST' && pathname === '/api/friends/message') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const friendId = cleanString(body.friendId, 80);
      const text = cleanString(body.text, 500);
      if (!text) return sendJson(res, 400, { error: '消息不能为空' });
      if (!friendshipBetween(auth.id, friendId)) return sendJson(res, 403, { error: '不是好友' });
      const message = {
        id: 'msg-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'),
        fromId: auth.id,
        toId: friendId,
        text,
        time: Date.now(),
        read: false
      };
      social.messages.push(message);
      social.messages = social.messages.slice(-5000);
      saveSocial();
      return sendJson(res, 201, { message: messagePublic(message, auth.id) });
    }

    if (req.method === 'POST' && pathname === '/api/matchmaking/join') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const now = Date.now();
      social.matchmaking = social.matchmaking.filter(entry => now - entry.createdAt < 60000);
      const existing = social.matchmaking.find(entry => entry.userId === auth.id);
      if (existing) return sendJson(res, 200, { status: 'waiting', entry: { id: existing.id, createdAt: existing.createdAt } });
      ensureRank(auth);
      const diffs = normalizeMatchDiffs(body.diffs);
      const clientCandidates = normalizeMatchCandidates(body.candidates);
      const others = social.matchmaking.filter(entry => entry.userId !== auth.id);
      if (!others.length) {
        const entry = {
          id: 'mm-' + now.toString(36) + crypto.randomBytes(4).toString('hex'),
          userId: auth.id,
          rankPoints: auth.rankPoints,
          diffs,
          candidates: clientCandidates,
          createdAt: now
        };
        social.matchmaking.push(entry);
        saveSocial();
        return sendJson(res, 200, { status: 'waiting', entry: { id: entry.id, createdAt: entry.createdAt } });
      }
      others.sort((a, b) => Math.abs(a.rankPoints - auth.rankPoints) - Math.abs(b.rankPoints - auth.rankPoints));
      const opponentEntry = others[0];
      const opponent = users.find(user => user.id === opponentEntry.userId);
      if (!opponent) {
        social.matchmaking = social.matchmaking.filter(entry => entry.id !== opponentEntry.id);
        saveSocial();
        return sendJson(res, 409, { error: '匹配玩家已失效，请重试' });
      }
      const opponentDiffs = normalizeMatchDiffs(opponentEntry.diffs);
      const commonDiffs = diffs.length && opponentDiffs.length
        ? diffs.filter(diff => opponentDiffs.includes(diff))
        : (diffs.length ? diffs : opponentDiffs);
      const communityPicks = eligibleMatchLevels(commonDiffs);
      const officialPicks = commonOfficialCandidates(
        { candidates: clientCandidates },
        { candidates: opponentEntry.candidates }
      );
      const picks = communityPicks.concat(officialPicks);
      if (!picks.length) {
        return sendJson(res, 409, { error: '当前没有双方都可游玩的谱面' });
      }
      const pick = picks[Math.floor(Math.random() * picks.length)];
      const snapshot = pick.official
        ? {
            id: pick.level.id,
            name: pick.level.name,
            artist: pick.level.artist,
            musicName: pick.level.musicName,
            musicArtist: pick.level.musicArtist,
            duration: pick.level.duration,
            bpm: pick.level.bpm,
            custom: false,
            official: true,
            charts: {}
          }
        : publicLevel(pick.level);
      const room = {
        id: 'br-' + now.toString(36) + crypto.randomBytes(5).toString('hex'),
        challengerId: auth.id,
        opponentId: opponent.id,
        levelId: pick.level.id,
        levelName: pick.level.name || pick.level.musicName || '对战关卡',
        diff: pick.diff,
        status: 'playing',
        createdAt: now,
        acceptedAt: now,
        startedAt: now,
        finishedAt: null,
        levelSnapshot: snapshot,
        challenger: { score: 0, progress: 0, status: 'ready', updatedAt: now },
        opponent: { score: 0, progress: 0, status: 'ready', updatedAt: now },
        result: null
      };
      social.matchmaking = social.matchmaking.filter(entry => entry.userId !== auth.id && entry.userId !== opponent.id);
      social.battleRooms.unshift(room);
      social.battleRooms = social.battleRooms.slice(-500);
      saveSocial();
      return sendJson(res, 201, { status: 'matched', room: battleRoomPublic(room, auth.id) });
    }

    if (req.method === 'GET' && pathname === '/api/matchmaking/status') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const now = Date.now();
      social.matchmaking = social.matchmaking.filter(entry => now - entry.createdAt < 60000);
      const waiting = social.matchmaking.find(entry => entry.userId === auth.id);
      if (waiting) return sendJson(res, 200, { status: 'waiting' });
      const room = social.battleRooms.find(item =>
        (item.challengerId === auth.id || item.opponentId === auth.id) &&
        ['playing', 'finished'].includes(item.status) &&
        (!item.finishedAt || now - item.finishedAt < 120000)
      );
      if (room) return sendJson(res, 200, { status: 'matched', room: battleRoomPublic(room, auth.id) });
      return sendJson(res, 200, { status: 'idle' });
    }

    if (req.method === 'POST' && pathname === '/api/matchmaking/cancel') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      social.matchmaking = social.matchmaking.filter(entry => entry.userId !== auth.id);
      saveSocial();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/battles/rooms') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const rooms = social.battleRooms
        .filter(room => room.challengerId === auth.id || room.opponentId === auth.id)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50)
        .map(room => battleRoomPublic(room, auth.id));
      return sendJson(res, 200, { rooms });
    }

    if (req.method === 'POST' && pathname === '/api/battles/invite') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const friendId = cleanString(body.friendId, 80);
      const levelId = cleanString(body.levelId, 120);
      const diff = cleanString(body.diff, 10);
      const levelName = cleanString(body.levelName, 120);
      if (!friendId || !levelId || !diff) return sendJson(res, 400, { error: '对战信息不完整' });
      if (!friendshipBetween(auth.id, friendId)) return sendJson(res, 403, { error: '不是好友' });
      const existing = social.battleRooms.find(room =>
        room.status === 'pending' &&
        ((room.challengerId === auth.id && room.opponentId === friendId) ||
          (room.opponentId === auth.id && room.challengerId === friendId))
      );
      if (existing) return sendJson(res, 200, { room: battleRoomPublic(existing, auth.id), duplicated: true });
      const now = Date.now();
      const room = {
        id: 'br-' + now.toString(36) + crypto.randomBytes(5).toString('hex'),
        challengerId: auth.id,
        opponentId: friendId,
        levelId,
        levelName,
        diff,
        status: 'pending',
        createdAt: now,
        acceptedAt: null,
        startedAt: null,
        finishedAt: null,
        challenger: { score: 0, progress: 0, status: 'waiting', updatedAt: now },
        opponent: { score: 0, progress: 0, status: 'waiting', updatedAt: now },
        result: null
      };
      social.battleRooms.unshift(room);
      social.battleRooms = social.battleRooms.slice(-500);
      saveSocial();
      return sendJson(res, 201, { room: battleRoomPublic(room, auth.id) });
    }

    const battleRoomMatch = /^\/api\/battles\/rooms\/([^/]+)\/(accept|decline|cancel|progress|finish)$/.exec(pathname);
    if (battleRoomMatch) {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const roomId = decodeURIComponent(battleRoomMatch[1]);
      const action = battleRoomMatch[2];
      const room = social.battleRooms.find(item => item.id === roomId);
      if (!room) return sendJson(res, 404, { error: '对战房间不存在' });
      const isChallenger = room.challengerId === auth.id;
      const isOpponent = room.opponentId === auth.id;
      if (!isChallenger && !isOpponent) return sendJson(res, 403, { error: '无权进入该对战' });
      const ownKey = isChallenger ? 'challenger' : 'opponent';
      const otherKey = isChallenger ? 'opponent' : 'challenger';

      if (action === 'accept') {
        if (!isOpponent || room.status !== 'pending') return sendJson(res, 409, { error: '当前房间不能接受' });
        room.status = 'playing';
        room.acceptedAt = Date.now();
        room.startedAt = room.acceptedAt;
        room[ownKey].status = 'ready';
        room[otherKey].status = 'ready';
        saveSocial();
        return sendJson(res, 200, { room: battleRoomPublic(room, auth.id) });
      }
      if (action === 'decline') {
        if (!isOpponent || room.status !== 'pending') return sendJson(res, 409, { error: '当前房间不能拒绝' });
        room.status = 'declined';
        saveSocial();
        return sendJson(res, 200, { room: battleRoomPublic(room, auth.id) });
      }
      if (action === 'cancel') {
        if (!isChallenger || !['pending', 'playing'].includes(room.status)) {
          return sendJson(res, 409, { error: '当前房间不能取消' });
        }
        room.status = 'cancelled';
        saveSocial();
        return sendJson(res, 200, { room: battleRoomPublic(room, auth.id) });
      }
      const body = await readBody(req);
      if (action === 'progress') {
        if (room.status !== 'playing') return sendJson(res, 409, { error: '对战尚未开始' });
        room[ownKey].score = Math.max(0, Math.min(1000000, Math.round(cleanNumber(body.score, room[ownKey].score))));
        room[ownKey].progress = Math.max(0, Math.min(1, cleanNumber(body.progress, room[ownKey].progress)));
        room[ownKey].status = cleanString(body.status, 20) || 'playing';
        room[ownKey].updatedAt = Date.now();
        saveSocial();
        return sendJson(res, 200, { room: battleRoomPublic(room, auth.id) });
      }
      if (action === 'finish') {
        if (!['playing', 'finished'].includes(room.status)) return sendJson(res, 409, { error: '对战尚未开始' });
        room[ownKey].score = Math.max(0, Math.min(1000000, Math.round(cleanNumber(body.score, room[ownKey].score))));
        room[ownKey].progress = 1;
        room[ownKey].status = 'finished';
        room[ownKey].updatedAt = Date.now();
        if (room.challenger.status === 'finished' && room.opponent.status === 'finished') {
          finalizeBattleRoom(room);
        }
        saveSocial();
        return sendJson(res, 200, { room: battleRoomPublic(room, auth.id) });
      }
    }

    if (req.method === 'GET' && /^\/api\/battles\/rooms\/[^/]+$/.test(pathname)) {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const room = social.battleRooms.find(item => item.id === decodeURIComponent(pathname.split('/').pop()));
      if (!room || (room.challengerId !== auth.id && room.opponentId !== auth.id)) {
        return sendJson(res, 404, { error: '对战房间不存在' });
      }
      return sendJson(res, 200, { room: battleRoomPublic(room, auth.id) });
    }

    if (req.method === 'POST' && pathname === '/api/battles/result') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const opponentId = cleanString(body.opponentId, 80);
      const battleId = cleanString(body.battleId, 100);
      if (!battleId || !friendshipBetween(auth.id, opponentId)) {
        return sendJson(res, 403, { error: '对战双方不是好友' });
      }
      const existing = social.battles.find(item => item.id === battleId);
      if (existing) return sendJson(res, 200, { ok: true, battle: existing, user: publicUser(auth) });
      const score = Math.max(0, Math.min(1000000, Math.round(cleanNumber(body.score, 0))));
      const opponentScore = Math.max(0, Math.min(1000000, Math.round(cleanNumber(body.opponentScore, 0))));
      const me = users.find(user => user.id === auth.id);
      const opponent = users.find(user => user.id === opponentId);
      if (!me || !opponent) return sendJson(res, 404, { error: '玩家不存在' });
      ensureRank(me);
      ensureRank(opponent);
      const draw = score === opponentScore;
      const win = score > opponentScore;
      let delta = 0;
      if (win) delta = 100;
      else if (!draw) delta = -50;
      const before = me.rankPoints;
      me.rankPoints = Math.max(0, Math.min(1500, before + delta));
      me.battles += 1;
      if (win) me.wins += 1;
      else if (!draw) me.losses += 1;
      const opponentDelta = draw ? 0 : (win ? -50 : 100);
      opponent.rankPoints = Math.max(0, Math.min(1500, opponent.rankPoints + opponentDelta));
      opponent.battles += 1;
      if (!win && !draw) opponent.wins += 1;
      else if (win) opponent.losses += 1;
      const battle = {
        id: battleId,
        challengerId: me.id,
        opponentId,
        levelId: cleanString(body.levelId, 120),
        diff: cleanString(body.diff, 10),
        score,
        opponentScore,
        winner: draw ? 'draw' : (win ? me.id : opponent.id),
        delta,
        opponentDelta,
        time: Date.now()
      };
      social.battles.unshift(battle);
      social.battles = social.battles.slice(-2000);
      saveUsers();
      saveSocial();
      return sendJson(res, 201, { ok: true, battle, user: publicUser(me), opponent: friendPublic(opponent) });
    }

    if (req.method === 'POST' && pathname === '/api/battle-reports') {
      const auth = getAuthUser(req);
      const report = await readBody(req);
      report.type = 'battle';
      report.reporterId = auth?.id || cleanString(report.reporterId, 80);
      report.receivedAt = Date.now();
      antiCheatReports.unshift(report);
      antiCheatReports = antiCheatReports.slice(-5000);
      saveAntiCheat();
      return sendJson(res, 201, { ok: true, stored: true });
    }

    if (req.method === 'GET' && pathname === '/api/levels') {
      sendJson(res, 200, { levels: levels.filter(level => level.published !== false).map(publicLevel) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/levels') {
      const body = await readBody(req);
      const auth = getAuthUser(req);
      if (req.headers.authorization && !auth) return sendJson(res, 401, { error: '登录已失效' });
      if (auth) {
        body.ownerId = auth.id;
        body.ownerName = auth.displayName;
        body.playerId = auth.id;
        body.playerName = auth.displayName;
      }
      const existing = body.id || body.levelId ? findLevel(body.id || body.levelId) : null;
      if (existing?.ownerId && body.ownerId && existing.ownerId !== body.ownerId) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      if (existing?.ownerId && body.playerId && existing.ownerId !== body.playerId) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      const level = normalizeLevel(body, existing);
      saveAudioFromDataUrl(level, body.audioDataUrl);
      const index = levels.findIndex(item => item.id === level.id);
      if (index >= 0) levels[index] = level;
      else levels.unshift(level);
      saveLevels();
      sendJson(res, existing ? 200 : 201, publicLevel(level));
      return;
    }

    const deleteMatch = /^\/api\/levels\/([^/]+)$/.exec(pathname);
    if (req.method === 'DELETE' && deleteMatch) {
      let body = {};
      try { body = await readBody(req); } catch (error) { body = {}; }
      const auth = getAuthUser(req);
      if (req.headers.authorization && !auth) return sendJson(res, 401, { error: '登录已失效' });
      if (auth) {
        body.playerId = auth.id;
        body.playerName = auth.displayName;
      }
      const level = findLevel(decodeURIComponent(deleteMatch[1]));
      if (!level) return sendJson(res, 404, { error: 'level not found' });
      if (level.ownerId && body.playerId && level.ownerId !== body.playerId) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      if (level.audioFile) {
        const filePath = path.join(AUDIO_DIR, path.basename(level.audioFile));
        try { fs.unlinkSync(filePath); } catch (error) {}
      }
      levels = levels.filter(item => item.id !== level.id && item.levelId !== level.levelId);
      saveLevels();
      return sendJson(res, 200, { ok: true });
    }

    const actionMatch = /^\/api\/levels\/([^/]+)\/action$/.exec(pathname);
    if (req.method === 'POST' && actionMatch) {
      const body = await readBody(req);
      const auth = getAuthUser(req);
      if (req.headers.authorization && !auth) return sendJson(res, 401, { error: '登录已失效' });
      if (auth) {
        body.playerId = auth.id;
        body.playerName = auth.displayName;
      }
      const level = findLevel(decodeURIComponent(actionMatch[1]));
      if (!level) return sendJson(res, 404, { error: 'level not found' });
      applyAction(level, body.type, body);
      saveLevels();
      sendJson(res, 200, publicLevel(level));
      return;
    }

    const downloadMatch = /^\/api\/levels\/([^/]+)\/download$/.exec(pathname);
    if (req.method === 'GET' && downloadMatch) {
      const level = findLevel(decodeURIComponent(downloadMatch[1]));
      if (!level || level.published === false) return sendJson(res, 404, { error: 'level not found' });
      const data = buildDdeLevel(level);
      const filename = (level.name || 'DDELV-chart').replace(/[\\/:*?"<>|]/g, '_') + '.DDELV';
      const body = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/x-dde-level+json; charset=utf-8',
        'Content-Length': body.length,
        'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
        'Access-Control-Allow-Origin': '*'
      });
      res.end(body);
      return;
    }

    const audioMatch = /^\/api\/levels\/([^/]+)\/audio$/.exec(pathname);
    if (req.method === 'GET' && audioMatch) {
      const level = findLevel(decodeURIComponent(audioMatch[1]));
      if (!level || level.published === false || !level.audioFile) return sendJson(res, 404, { error: 'audio not found' });
      const filePath = path.join(AUDIO_DIR, path.basename(level.audioFile));
      const mime = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      sendFile(res, filePath, mime);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/anticheat') {
      const report = await readBody(req);
      report.receivedAt = Date.now();
      antiCheatReports.unshift(report);
      antiCheatReports = antiCheatReports.slice(-5000);
      saveAntiCheat();
      sendJson(res, 201, { ok: true, stored: true });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/anticheat') {
      sendJson(res, 200, { reports: antiCheatReports.slice(-500) });
      return;
    }

    if (req.method === 'GET') {
      serveStatic(req, res, pathname);
      return;
    }

    sendJson(res, 405, { error: 'method not allowed' });
  } catch (error) {
    const status = error.message === 'forbidden' ? 403 : 400;
    sendJson(res, status, { error: error.message || 'bad request' });
  }
});

server.listen(PORT, HOST, () => {
  console.log('DanceDanceErolution community server running at http://' + HOST + ':' + PORT);
  console.log('Static game: http://localhost:' + PORT + '/');
});
