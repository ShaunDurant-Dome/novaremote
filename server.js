const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
let gymRenderer = null;
try {
    gymRenderer = require('./gymRenderer');
    console.log('[GYM RENDERER] Loaded server-side 1080x1920 PNG renderer for legacy Android screens.');
} catch (e) {
    console.warn('[GYM RENDERER] Optional renderer unavailable:', e.message);
}

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 5000;
const SERVER_BOOT_ID = Date.now().toString();

// Determine the storage path (detecting Render persistent disk mounts)
let uploadsDir = path.join(__dirname, 'public', 'uploads');

if (fs.existsSync('/public/uploads')) {
    uploadsDir = '/public/uploads';
    console.log('[STORAGE] Using Render absolute mount disk at: /public/uploads');
} else if (fs.existsSync('/opt/render/project/src/public/uploads')) {
    uploadsDir = '/opt/render/project/src/public/uploads';
    console.log('[STORAGE] Using Render absolute source disk at: /opt/render/project/src/public/uploads');
} else {
    console.log(`[STORAGE] Using local directory: ${uploadsDir}`);
}

if (!fs.existsSync(uploadsDir)) {
    try {
        fs.mkdirSync(uploadsDir, { recursive: true });
    } catch (err) {
        console.warn(`[STORAGE] Error creating directory ${uploadsDir}:`, err.message);
    }
}

function getDefaultGymConfig() {
    return {
        defaultHours: {
            weekday: '05:30 – 20:00',
            saturday: '07:00 – 16:00',
            sunday: '08:00 – 14:00'
        },
        dateOverrides: {
            '2026-12-24': { type: 'special', hours: '06:00 – 13:00', label: 'Christmas Eve' },
            '2026-12-25': { type: 'closed', hours: '', label: 'Christmas Day' },
            '2026-12-26': { type: 'closed', hours: '', label: 'Family Day' },
            '2026-12-31': { type: 'special', hours: '06:00 – 14:00', label: "New Year's Eve" },
            '2027-01-01': { type: 'closed', hours: '', label: "New Year's Day" }
        },
        classesByDay: {
            Mon: [
                { time: '06:00', name: 'HIIT BURN', studio: 'Main Studio', duration: '45 min', coach: 'Coach Marco' },
                { time: '07:30', name: 'SPINNING POWER', studio: 'Cycling Studio', duration: '45 min', coach: 'Coach Anna' },
                { time: '17:15', name: 'BOXING FITNESS', studio: 'Arena Zone', duration: '45 min', coach: 'Coach Devon' },
                { time: '18:30', name: 'FUNCTIONAL STRENGTH', studio: 'HPC Floor', duration: '60 min', coach: 'Coach Marco' }
            ],
            Tue: [
                { time: '06:00', name: 'METCON CIRCUIT', studio: 'HPC Floor', duration: '45 min', coach: 'Coach Devon' },
                { time: '09:00', name: 'PILATES & CORE', studio: 'Wellness Studio', duration: '60 min', coach: 'Coach Sarah' },
                { time: '17:30', name: 'SPINNING ENDURANCE', studio: 'Cycling Studio', duration: '45 min', coach: 'Coach Anna' }
            ],
            Wed: [
                { time: '06:00', name: 'HIIT BURN', studio: 'Main Studio', duration: '45 min', coach: 'Coach Marco' },
                { time: '07:30', name: 'SPINNING POWER', studio: 'Cycling Studio', duration: '45 min', coach: 'Coach Anna' },
                { time: '09:00', name: 'PILATES & CORE', studio: 'Wellness Studio', duration: '60 min', coach: 'Coach Sarah' },
                { time: '17:15', name: 'BOXING FITNESS', studio: 'Arena Zone', duration: '45 min', coach: 'Coach Devon' },
                { time: '18:30', name: 'FUNCTIONAL STRENGTH', studio: 'HPC Floor', duration: '60 min', coach: 'Coach Marco' }
            ],
            Thu: [
                { time: '06:00', name: 'STRENGTH & MOBILITY', studio: 'HPC Floor', duration: '45 min', coach: 'Coach Marco' },
                { time: '09:00', name: 'YOGA FLOW', studio: 'Wellness Studio', duration: '60 min', coach: 'Coach Sarah' },
                { time: '17:30', name: 'SPINNING SPRINT', studio: 'Cycling Studio', duration: '45 min', coach: 'Coach Anna' }
            ],
            Fri: [
                { time: '06:00', name: 'FRIDAY BURN HIIT', studio: 'Main Studio', duration: '45 min', coach: 'Coach Devon' },
                { time: '07:30', name: 'SPINNING POWER', studio: 'Cycling Studio', duration: '45 min', coach: 'Coach Anna' },
                { time: '16:30', name: 'ATHLETIC CORE', studio: 'HPC Floor', duration: '45 min', coach: 'Coach Marco' }
            ],
            Sat: [
                { time: '08:00', name: 'WEEKEND TEAM WOD', studio: 'HPC Floor', duration: '60 min', coach: 'Coach Marco' },
                { time: '09:30', name: 'SPIN & STRETCH', studio: 'Cycling Studio', duration: '45 min', coach: 'Coach Anna' }
            ],
            Sun: [
                { time: '09:00', name: 'RECOVERY MOBILITY', studio: 'Wellness Studio', duration: '45 min', coach: 'Coach Sarah' }
            ]
        },
        scheduleFooter: 'BOOK YOUR SPOT AT GYM RECEPTION • 2ND FLOOR',
        spotlight: {
            eyebrow: '2ND FLOOR • HIGH PERFORMANCE',
            line1: 'TRAIN',
            line2: 'WITH',
            line3: 'PURPOSE',
            pillars: [
                { title: 'STRENGTH', sub: 'Free Weights & Racks' },
                { title: 'CARDIO', sub: 'Spinning & Endurance' },
                { title: 'RECOVERY', sub: 'Mobility & Stretch' }
            ]
        },
        essentials: {
            cards: [
                { icon: 'towel', title: 'BRING A TOWEL', desc: 'Please wipe down equipment' },
                { icon: 'dumbbell', title: 'RE-RACK WEIGHTS', desc: 'Keep training zones clear' },
                { icon: 'water', title: 'STAY HYDRATED', desc: 'Refill station by reception' },
                { icon: 'nosmoking', title: 'NO SMOKING OR VAPING', desc: 'Strictly prohibited inside The Dome' },
                { icon: 'shoe', title: 'PROPER GYM ATTIRE', desc: 'Closed athletic shoes required' }
            ],
            promoTitle: 'PERSONAL TRAINING & BIOMECHANICS',
            promoSub: 'Ask at 2nd Floor Gym Reception Today'
        }
    };
}

// Global State (Multi-Screen)
let state = {
    mediaLibrary: [],      // Global library of uploaded files: { id, name, filename, type }
    screens: {
        "default": {
            name: "Big LED Screen",
            playlist: [],  // Array of: { id, name, filename, type: 'video'|'image'|'temp', duration: 10 }
            currentIndex: -1,
            isPlaying: false,
            volume: 1.0,
            isBlackout: false,
            ticker: {
                enabled: false,
                text: 'Welcome to The Dome Namibia',
                speed: 5,
                color: '#ffffff',
                bgColor: 'rgba(0, 0, 0, 0.6)'
            },
            blackoutSchedule: {
                enabled: false,
                onTime: '22:00',
                offTime: '08:00'
            },
            lastScheduledState: null
        }
    },
    savedPlaylists: [],    // Array of: { name: 'Morning Ads', playlist: [...] }
    scheduledEvents: [],   // Array of: { id, title, screenId, playlistName, startDateTime, endDateTime, endAction, status, snapshots }
    gymConfig: getDefaultGymConfig(),
    screenConfig: {
        x: 1920,
        y: 0,
        width: 1920,
        height: 1080
    },
    domeManagementApiUrl: '',
    spotifyConfig: null
};

// Load saved state if exists
const stateFile = path.join(uploadsDir, 'state.json');
function loadState() {
    // Migration: if state.json is in root, move it to public/uploads
    const oldStateFile = path.join(__dirname, 'state.json');
    
    if (fs.existsSync(oldStateFile) && !fs.existsSync(stateFile)) {
        try {
            fs.renameSync(oldStateFile, stateFile);
            console.log('[MIGRATION] Moved state.json from root to public/uploads/');
        } catch (err) {
            console.warn('[MIGRATION] Failed to move state.json:', err.message);
        }
    }

    if (fs.existsSync(stateFile)) {
        try {
            const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
            state = { ...state, ...data };
            if (!Array.isArray(state.scheduledEvents)) {
                state.scheduledEvents = [];
            }
            if (!state.gymConfig || typeof state.gymConfig !== 'object') {
                state.gymConfig = getDefaultGymConfig();
            } else {
                const defGym = getDefaultGymConfig();
                const mergedEss = { ...defGym.essentials, ...(state.gymConfig.essentials || {}) };
                if (Array.isArray(mergedEss.cards) && mergedEss.cards.length < 5) {
                    const extras = defGym.essentials.cards.slice(mergedEss.cards.length);
                    mergedEss.cards = mergedEss.cards.concat(extras);
                }
                state.gymConfig = {
                    ...defGym,
                    ...state.gymConfig,
                    defaultHours: { ...defGym.defaultHours, ...(state.gymConfig.defaultHours || {}) },
                    dateOverrides: state.gymConfig.dateOverrides || defGym.dateOverrides,
                    classesByDay: state.gymConfig.classesByDay || defGym.classesByDay,
                    spotlight: { ...defGym.spotlight, ...(state.gymConfig.spotlight || {}) },
                    essentials: mergedEss
                };
            }

            // Migration: Ensure TV screens have valid resolution, preserving BOTH ultra-wide LED banners (960x192) AND vertical portrait screens (e.g. 1080x1920)
            if (state.screens) {
                for (let sid in state.screens) {
                    const cleanSid = sid.toLowerCase().trim();
                    const isLedBanner = cleanSid.includes('led') || cleanSid.includes('banner') || cleanSid.includes('big');
                    const curW = parseInt(state.screens[sid].width) || 0;
                    const curH = parseInt(state.screens[sid].height) || 0;
                    const isPortrait = curH > curW && curH >= 1000 && curW >= 600;
                    if (isLedBanner) {
                        console.log(`[MIGRATION] Restoring LED Banner screen '${sid}' resolution to 960x192`);
                        state.screens[sid].width = 960;
                        state.screens[sid].height = 192;
                    } else if (sid !== 'default' && !isPortrait && (curH < 500 || curW < 500)) {
                        console.log(`[MIGRATION] Updating TV screen '${sid}' resolution from ${curW}x${curH} to 1920x1080`);
                        state.screens[sid].width = 1920;
                        state.screens[sid].height = 1080;
                    }
                }
            }
            
            // Migrate all screen keys to lowercase and clean them
            const migratedScreens = {};
            for (let sid in state.screens) {
                const cleanedSid = sid.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
                migratedScreens[cleanedSid] = state.screens[sid];
            }
            state.screens = migratedScreens;

            // If default screen playlist is empty, copy from first populated playlist so default screen is never blank
            if (state.screens['default'] && (!state.screens['default'].playlist || state.screens['default'].playlist.length === 0)) {
                for (let sid in state.screens) {
                    if (sid !== 'default' && state.screens[sid].playlist && state.screens[sid].playlist.length > 0) {
                        console.log(`[MIGRATION] Populating empty default screen playlist from screen '${sid}'`);
                        state.screens['default'].playlist = JSON.parse(JSON.stringify(state.screens[sid].playlist));
                        state.screens['default'].currentIndex = 0;
                        state.screens['default'].isPlaying = true;
                        break;
                    }
                }
            }

            // Preserve previous play/pause state across server restarts so live screens resume seamlessly
            for (let sid in state.screens) {
                state.screens[sid].isPlaying = !!state.screens[sid].isPlaying;
                
                // Migrate per-screen resolution properties
                if (state.screens[sid].width === undefined) {
                    state.screens[sid].width = state.screenConfig ? state.screenConfig.width : (sid === 'default' ? 960 : 1920);
                }
                if (state.screens[sid].height === undefined) {
                    state.screens[sid].height = state.screenConfig ? state.screenConfig.height : (sid === 'default' ? 192 : 1080);
                }

                const defaultDays = {};
                for (let i = 0; i < 7; i++) {
                    defaultDays[i] = { enabled: true, onTime: '22:00', offTime: '08:00' };
                }

                if (!state.screens[sid].blackoutSchedule) {
                    state.screens[sid].blackoutSchedule = {
                        enabled: false,
                        days: defaultDays
                    };
                } else if (!state.screens[sid].blackoutSchedule.days) {
                    const oldOn = state.screens[sid].blackoutSchedule.onTime || '22:00';
                    const oldOff = state.screens[sid].blackoutSchedule.offTime || '08:00';
                    const oldEnabled = state.screens[sid].blackoutSchedule.enabled !== undefined ? !!state.screens[sid].blackoutSchedule.enabled : false;
                    
                    const migratedDays = {};
                    for (let i = 0; i < 7; i++) {
                        migratedDays[i] = { enabled: true, onTime: oldOn, offTime: oldOff };
                    }
                    
                    state.screens[sid].blackoutSchedule = {
                        enabled: oldEnabled,
                        days: migratedDays
                    };
                }
                
                if (state.screens[sid].lastScheduledState === undefined) {
                    state.screens[sid].lastScheduledState = null;
                }
                if (state.screens[sid].spotifyConfig === undefined) {
                    if (sid === 'default' && state.spotifyConfig) {
                        state.screens[sid].spotifyConfig = state.spotifyConfig;
                    } else {
                        state.screens[sid].spotifyConfig = null;
                    }
                }
            }
        } catch (e) {
            console.error('Error reading state file, using defaults.', e);
        }
    }
}
const screenSlideTimers = {};
const mp4DurationCache = new Map();

// Fast, zero-dependency MP4 container duration reader (parses moov -> mvhd)
function getMp4DurationSeconds(filename) {
    if (!filename) return null;
    if (mp4DurationCache.has(filename)) return mp4DurationCache.get(filename);
    try {
        const filePath = path.join(uploadsDir, path.basename(filename));
        if (!fs.existsSync(filePath)) return null;
        const fd = fs.openSync(filePath, 'r');
        try {
            const stat = fs.fstatSync(fd);
            const fileSize = stat.size;
            const hdr = Buffer.alloc(16);
            let offset = 0;

            const readBoxHeader = (pos) => {
                if (pos + 8 > fileSize) return null;
                const n = fs.readSync(fd, hdr, 0, Math.min(16, fileSize - pos), pos);
                if (n < 8) return null;
                let size = hdr.readUInt32BE(0);
                const type = hdr.toString('ascii', 4, 8);
                let headerLen = 8;
                if (size === 1 && n >= 16) {
                    size = Number(hdr.readBigUInt64BE(8));
                    headerLen = 16;
                } else if (size === 0) {
                    size = fileSize - pos;
                }
                if (size < headerLen) return null;
                return { type, size, headerLen, dataStart: pos + headerLen, end: Math.min(fileSize, pos + size) };
            };

            while (offset + 8 <= fileSize) {
                const box = readBoxHeader(offset);
                if (!box) break;
                if (box.type === 'moov') {
                    let subPos = box.dataStart;
                    while (subPos + 8 <= box.end) {
                        const sub = readBoxHeader(subPos);
                        if (!sub) break;
                        if (sub.type === 'mvhd') {
                            const mvhdBuf = Buffer.alloc(Math.min(40, sub.end - sub.dataStart));
                            fs.readSync(fd, mvhdBuf, 0, mvhdBuf.length, sub.dataStart);
                            const version = mvhdBuf[0];
                            let timescale = 0;
                            let duration = 0;
                            if (version === 0 && mvhdBuf.length >= 20) {
                                timescale = mvhdBuf.readUInt32BE(12);
                                duration = mvhdBuf.readUInt32BE(16);
                            } else if (version === 1 && mvhdBuf.length >= 32) {
                                timescale = mvhdBuf.readUInt32BE(20);
                                duration = Number(mvhdBuf.readBigUInt64BE(24));
                            }
                            if (timescale > 0 && duration > 0) {
                                const secs = duration / timescale;
                                mp4DurationCache.set(filename, secs);
                                return secs;
                            }
                            break;
                        }
                        subPos = sub.end;
                    }
                    break;
                }
                offset = box.end;
            }
        } finally {
            fs.closeSync(fd);
        }
    } catch (e) {
        console.warn('[MP4 DURATION] Could not parse duration for', filename, e.message);
    }
    mp4DurationCache.set(filename, null);
    return null;
}

function hasLiveBrowserPlayer(sid) {
    let found = false;
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN && client.screenId === sid && !client.isPreview) {
            found = true;
        }
    });
    return found;
}

function getWindhoekNowInfo() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Africa/Windhoek',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hour12: false
    }).formatToParts(now);

    const map = {};
    for (const p of parts) map[p.type] = p.value;
    let hr = map.hour || '00';
    if (hr === '24') hr = '00';
    const yyyy = map.year || '2026';
    const mm = (map.month || '01').padStart(2, '0');
    const dd = (map.day || '01').padStart(2, '0');
    const min = (map.minute || '00').padStart(2, '0');
    const hh = hr.padStart(2, '0');
    const dayNamesMap = { 'Sun': 0, 'Mon': 1, 'Tue': 2, 'Wed': 3, 'Thu': 4, 'Fri': 5, 'Sat': 6 };

    return {
        dateTimeStr: `${yyyy}-${mm}-${dd}T${hh}:${min}`,
        timeStr: `${hh}:${min}`,
        weekdayStr: map.weekday || 'Mon',
        currentDay: dayNamesMap[map.weekday] !== undefined ? dayNamesMap[map.weekday] : 1
    };
}

function isPlaylistItemActive(item, nowDateTimeStr) {
    if (!item) return false;
    if (item.enabled === false) return false;
    const nowStr = nowDateTimeStr || getWindhoekNowInfo().dateTimeStr;
    if (item.scheduleStart && item.scheduleStart.trim() !== '' && nowStr < item.scheduleStart.trim()) {
        return false;
    }
    if (item.scheduleEnd && item.scheduleEnd.trim() !== '' && nowStr >= item.scheduleEnd.trim()) {
        return false;
    }
    return true;
}

function findNextActivePlaylistIndex(playlist, currentIndex, direction = 1, nowDateTimeStr) {
    if (!Array.isArray(playlist) || playlist.length === 0) return -1;
    const nowStr = nowDateTimeStr || getWindhoekNowInfo().dateTimeStr;
    const len = playlist.length;
    const startIdx = (currentIndex >= 0 && currentIndex < len) ? currentIndex : 0;

    for (let step = 1; step <= len; step++) {
        const idx = (startIdx + (direction * step) + (len * 10)) % len;
        if (isPlaylistItemActive(playlist[idx], nowStr)) {
            return idx;
        }
    }
    return -1; // No active items in current window
}

function armScreenSlideTimer(sid) {
    if (screenSlideTimers[sid]) {
        clearTimeout(screenSlideTimers[sid]);
        delete screenSlideTimers[sid];
    }

    const screen = state.screens[sid];
    if (!screen || !screen.isPlaying || screen.isBlackout || !screen.playlist || screen.playlist.length === 0) {
        return;
    }

    const nowStr = getWindhoekNowInfo().dateTimeStr;

    if (screen.currentIndex < 0 || screen.currentIndex >= screen.playlist.length) {
        screen.currentIndex = 0;
    }

    // If current item is outside its active schedule window, jump to next active item
    if (!isPlaylistItemActive(screen.playlist[screen.currentIndex], nowStr)) {
        const nextValid = findNextActivePlaylistIndex(screen.playlist, screen.currentIndex, 1, nowStr);
        if (nextValid !== -1 && nextValid !== screen.currentIndex) {
            screen.currentIndex = nextValid;
            saveState();
            broadcastScreenState(sid);
            broadcastGlobalState();
        } else if (nextValid === -1) {
            return;
        }
    }

    const item = screen.playlist[screen.currentIndex];
    if (!item) return;

    let durationSec = Math.max(1, parseInt(item.duration) || 15);
    if (item.type === 'video') {
        const customDur = parseInt(item.duration) || 0;
        const mp4Sec = getMp4DurationSeconds(item.filename);
        const liveWsPlayer = hasLiveBrowserPlayer(sid);
        if (customDur > 0) {
            // User explicitly set a video duration (loops cleanly until timer expires)
            durationSec = customDur;
        } else if (!liveWsPlayer) {
            // HTTP-polling kiosk (e.g. Android 4.2.2) or headless screen: server MUST advance after video!
            // Add a small 2s buffer for 5s poll sync so the TV completes a full play cleanly
            durationSec = mp4Sec ? Math.max(8, Math.ceil(mp4Sec) + 2) : 24;
        } else {
            // Live browser player connected: player triggers NEXT via vidEl.onended; arm safety fallback timer
            durationSec = mp4Sec ? Math.max(20, Math.ceil(mp4Sec) + 15) : 300;
        }
    }
    console.log(`[SLIDE TIMER] Arming server timer for screen '${sid}' item '${item.name}' (${item.type}) duration: ${durationSec}s`);
    screenSlideTimers[sid] = setTimeout(() => {
        delete screenSlideTimers[sid];
        if (screen.isPlaying && !screen.isBlackout && screen.playlist.length > 0) {
            const nextIdx = findNextActivePlaylistIndex(screen.playlist, screen.currentIndex, 1);
            if (nextIdx !== -1 && nextIdx !== screen.currentIndex) {
                screen.currentIndex = nextIdx;
                console.log(`[SLIDE TIMER] Server advancing screen '${sid}' to index ${screen.currentIndex}`);
                saveState();
                broadcastScreenState(sid);
                broadcastGlobalState();
            }
            // Silently re-arm even when only 1 slide is currently active (no flicker!)
            armScreenSlideTimer(sid);
        }
    }, durationSec * 1000);
}

loadState();

// Arm screen slide timers for all screens on server startup
for (let sid in state.screens) {
    armScreenSlideTimer(sid);
}

function saveState() {
    try {
        const uploadsDir = path.dirname(stateFile);
        if (!fs.existsSync(uploadsDir)) {
            fs.mkdirSync(uploadsDir, { recursive: true });
        }
        fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8');
    } catch (e) {
        console.error('Error writing state file:', e);
    }
}

// Ensure a screen exists in state
function ensureScreenExists(screenId) {
    if (!screenId || screenId === 'admin') return;
    if (!state.screens[screenId]) {
        const isBigLED = (screenId === 'default');
        state.screens[screenId] = {
            name: screenId.charAt(0).toUpperCase() + screenId.slice(1) + " Screen",
            width: isBigLED ? 960 : 1920,
            height: isBigLED ? 192 : 1080,
            playlist: [],
            currentIndex: -1,
            isPlaying: false,
            volume: 1.0,
            isBlackout: false,
            ticker: {
                enabled: false,
                text: 'Welcome to The Dome',
                speed: 5,
                color: '#ffffff',
                bgColor: 'rgba(0, 0, 0, 0.6)'
            },
            blackoutSchedule: {
                enabled: false,
                days: {
                    0: { enabled: true, onTime: '22:00', offTime: '08:00' },
                    1: { enabled: true, onTime: '22:00', offTime: '08:00' },
                    2: { enabled: true, onTime: '22:00', offTime: '08:00' },
                    3: { enabled: true, onTime: '22:00', offTime: '08:00' },
                    4: { enabled: true, onTime: '22:00', offTime: '08:00' },
                    5: { enabled: true, onTime: '22:00', offTime: '08:00' },
                    6: { enabled: true, onTime: '22:00', offTime: '08:00' }
                }
            },
            lastScheduledState: null,
            spotifyConfig: null
        };
        saveState();
        broadcastGlobalState();
    }
}

// Live Device Presence Tracker (tracks BOTH real non-preview WebSocket TVs AND HTTP-polling Android 4.2.2 TVs!)
const kioskPresenceByScreen = {}; // { [screenId]: { lastSeen, version, localIp, ua } }
const KIOSK_ONLINE_TTL_MS = 25000;
let lastPresenceSignature = '';

function recordKioskHeartbeat(req, ua, vMatch) {
    if (!ua || !ua.includes('NovaRemoteLegacyKiosk')) return;
    const now = Date.now();
    const version = vMatch ? `v${vMatch[1]}.${vMatch[2]}` : 'v1.x';
    const rawSid = String(req.query.screenId || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const localIp = String(req.query.ip || '').trim();

    let targetSid = rawSid;
    if (!targetSid && state && state.screens) {
        // Smart version attribution for already-mounted v1.8 / v2.2 Android 4.2.2 TVs (zero APK reinstall needed!)
        const verNum = vMatch ? (parseInt(vMatch[1], 10) * 100 + parseInt(vMatch[2], 10)) : 0;
        if (verNum >= 200 && state.screens['second']) {
            targetSid = 'second';
        } else if (verNum >= 108 && verNum < 200 && state.screens['fourthfloor']) {
            targetSid = 'fourthfloor';
        } else if (state.screens['second']) {
            targetSid = 'second';
        }
    }
    if (!targetSid) return;

    const prev = kioskPresenceByScreen[targetSid];
    const wasOffline = !prev || (now - prev.lastSeen > KIOSK_ONLINE_TTL_MS);
    kioskPresenceByScreen[targetSid] = { lastSeen: now, version, localIp };
    if (wasOffline) {
        broadcastGlobalState();
    }
}

function buildDeviceStatusMap() {
    const now = Date.now();
    const status = {};
    const screenIds = Object.keys((state && state.screens) || {}).filter(s => s !== 'admin');
    for (const sid of screenIds) {
        status[sid] = { online: false, mode: 'none', lastSeen: 0, count: 0, version: '', localIp: '' };
    }

    // 1. Count real live WebSocket players (EXCLUDING Dashboard preview iframes!)
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN && client.screenId && client.screenId !== 'admin' && !client.isPreview) {
            const sid = client.screenId;
            if (!status[sid]) status[sid] = { online: false, mode: 'none', lastSeen: 0, count: 0, version: '', localIp: '' };
            status[sid].online = true;
            status[sid].mode = 'ws';
            status[sid].lastSeen = now;
            status[sid].count += 1;
        }
    });

    // 2. Count HTTP-polling Android 4.2.2 Kiosk TVs seen within the last 25 seconds
    for (const [sid, info] of Object.entries(kioskPresenceByScreen)) {
        if (!status[sid]) status[sid] = { online: false, mode: 'none', lastSeen: 0, count: 0, version: '', localIp: '' };
        const ageMs = now - info.lastSeen;
        if (ageMs <= KIOSK_ONLINE_TTL_MS) {
            status[sid].online = true;
            status[sid].mode = status[sid].mode === 'ws' ? 'ws+kiosk' : 'kiosk';
            status[sid].lastSeen = info.lastSeen;
            status[sid].version = info.version || '';
            status[sid].localIp = info.localIp || '';
            status[sid].count += 1;
        } else if (!status[sid].online && info.lastSeen > status[sid].lastSeen) {
            status[sid].lastSeen = info.lastSeen;
            status[sid].version = info.version || '';
            status[sid].localIp = info.localIp || '';
        }
    }
    return status;
}

// Broadcast helper
function broadcastGlobalState() {
    const deviceStatus = buildDeviceStatusMap();
    const uniqueActiveScreens = Object.entries(deviceStatus)
        .filter(([, info]) => info.online)
        .map(([sid]) => sid);
    lastPresenceSignature = uniqueActiveScreens.slice().sort().join(',');

    const adminMessage = JSON.stringify({ 
        type: 'GLOBAL_STATE_UPDATE', 
        state,
        activeScreens: uniqueActiveScreens,
        deviceStatus
    });
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            if (client.screenId === 'admin') {
                client.send(adminMessage);
            }
        }
    });
}

// Watchdog every 10s: notify open Dashboards automatically when an Android TV goes offline (>25s silent)
setInterval(() => {
    const ds = buildDeviceStatusMap();
    const sig = Object.entries(ds).filter(([, info]) => info.online).map(([sid]) => sid).sort().join(',');
    if (sig !== lastPresenceSignature) {
        broadcastGlobalState();
    }
}, 10000);

function broadcastScreenState(screenId) {
    ensureScreenExists(screenId);
    const screen = state.screens[screenId];
    const playerMessage = JSON.stringify({ 
        type: 'STATE_UPDATE', 
        screenId, 
        state: screen,
        gymConfig: state.gymConfig,
        screenConfig: {
            width: screen.width || 960,
            height: screen.height || 192
        }
    });
    
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            if (client.screenId === screenId) {
                client.send(playerMessage);
            }
        }
    });
}

// Multer Storage config
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadsDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});
const upload = multer({
    storage,
    fileFilter: (req, file, cb) => {
        const filetypes = /jpeg|jpg|png|gif|mp4|webm|mov/;
        const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = filetypes.test(file.mimetype);
        if (extname && mimetype) {
            return cb(null, true);
        }
        cb(new Error('Only images (jpg/png/gif) and videos (mp4/webm/mov) are allowed!'));
    }
});

// Middleware
app.use(express.json());

const GYM_SLIDE_TYPES = new Set(['gym_hub', 'gym_schedule', 'gym_spotlight', 'gym_essentials']);
let lastKnownTemps = { outdoor: 21.0, mainHall: 22.0 };

// Dynamic on-the-fly 720x1280 opaque JPEG (and optional PNG) endpoint for legacy Android 4.2.2 screens (low RAM, zero APK reinstall!)
app.get('/uploads/:filename', (req, res, next) => {
    const fn = req.params.filename || '';
    const valdMatch = fn.match(/^vald_legacy_(?:static|f[0-2])\.jpg$/);
    if (valdMatch) {
        const valdFile = path.join(__dirname, 'public', 'vald_legacy', fn);
        if (fs.existsSync(valdFile)) {
            res.setHeader('Content-Type', 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            return res.sendFile(valdFile);
        }
    }
    const m = fn.match(/^gym_render_(gym_(?:hub|schedule|spotlight|essentials))_p(\d+)_([a-f0-9]+)\.(jpg|png)$/);
    if (!m || !gymRenderer) return next();
    try {
        const slideType = m[1];
        const pageIdx = parseInt(m[2], 10) || 0;
        const ext = m[4];
        const imgBuf = gymRenderer.renderGymSlideImage(slideType, state.gymConfig, lastKnownTemps, pageIdx, fn, ext);
        res.setHeader('Content-Type', ext === 'jpg' ? 'image/jpeg' : 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return res.send(imgBuf);
    } catch (err) {
        console.error('[GYM RENDERER] Render error:', err);
        return res.status(500).send('Render error');
    }
});

// Explicitly serve uploads folder from the calculated uploadsDir
app.use('/uploads', express.static(uploadsDir, {
    maxAge: '1y',
    setHeaders: (res, filePath, stat) => {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
}));

app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: 0,
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        }
    }
}));

let cachedSwakopmundWeather = {
    temp: 18.0,
    humidity: '75%',
    windSpeed: '12 kts SW',
    fogStatus: 'Morning Fog Clearing',
    uvIndex: 'UV 4 (Moderate)',
    lastUpdated: Date.now()
};

function getCompassDirection(degrees) {
    const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const index = Math.round((degrees % 360) / 22.5) % 16;
    return directions[index];
}

function getWeatherStatusFromWmoCode(code) {
    if (code === 45 || code === 48) return '☁️ Coastal Fog Warning';
    if (code === 1 || code === 2 || code === 3) return '🌥️ Morning Fog Clearing';
    if (code === 0) return '☀️ Clear Coastal Skies';
    if (code >= 51 && code <= 67) return '🌧️ Coastal Drizzle';
    if (code >= 80 && code <= 99) return '⛈️ Coastal Rain Warning';
    return '⛅ Coastal Breeze';
}

async function fetchSwakopmundWeather() {
    try {
        const url = 'https://api.open-meteo.com/v1/forecast?latitude=-22.6784&longitude=14.5269&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,uv_index&wind_speed_unit=kn';
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (res.ok) {
            const data = await res.json();
            if (data && data.current) {
                const curr = data.current;
                const windDir = getCompassDirection(curr.wind_direction_10m || 0);
                const speed = Math.round(curr.wind_speed_10m || 0);
                const uv = parseFloat(curr.uv_index || 0).toFixed(1);
                let uvLabel = 'Low';
                if (uv >= 3 && uv <= 5) uvLabel = 'Moderate';
                else if (uv >= 6 && uv <= 7) uvLabel = 'High';
                else if (uv >= 8) uvLabel = 'Very High';

                cachedSwakopmundWeather = {
                    temp: curr.temperature_2m !== undefined ? curr.temperature_2m : 18.0,
                    humidity: `${Math.round(curr.relative_humidity_2m || 75)}%`,
                    windSpeed: `${speed} kts ${windDir}`,
                    fogStatus: getWeatherStatusFromWmoCode(curr.weather_code || 0),
                    uvIndex: `UV ${uv} (${uvLabel})`,
                    lastUpdated: Date.now()
                };
                if (!state.domeManagementApiUrl && curr.temperature_2m !== undefined) {
                    lastKnownTemps.outdoor = parseFloat(curr.temperature_2m);
                }
                console.log('[WEATHER] Swakopmund live weather updated:', cachedSwakopmundWeather);
            }
        }
    } catch (err) {
        console.warn('[WEATHER] Could not fetch live Swakopmund weather from Open-Meteo, using fallback:', err.message);
    }
}

// Fetch live Swakopmund weather every 10 minutes
setInterval(fetchSwakopmundWeather, 10 * 60 * 1000);
fetchSwakopmundWeather();

// Background sync of live Dome Management temperatures (feeds server-side Android 4.2.2 Gym Hub renders!)
async function refreshDomeManagementTemps() {
    if (!state.domeManagementApiUrl) return;
    try {
        let fetchUrl = state.domeManagementApiUrl;
        if (fetchUrl.endsWith('.com') || fetchUrl.endsWith('.com/')) {
            fetchUrl = fetchUrl.replace(/\/$/, '') + '/api/state';
        }
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const response = await fetch(fetchUrl, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (response.ok) {
            const data = await response.json();
            let outdoor = lastKnownTemps.outdoor;
            let mainHall = lastKnownTemps.mainHall;
            if (data.utilities) {
                if (data.utilities.outside_temp !== undefined) outdoor = parseFloat(data.utilities.outside_temp);
                if (data.utilities.hall_temp !== undefined) mainHall = parseFloat(data.utilities.hall_temp);
            } else {
                if (data.outdoor !== undefined) outdoor = parseFloat(data.outdoor);
                else if (data.out !== undefined) outdoor = parseFloat(data.out);
                if (data.mainHall !== undefined) mainHall = parseFloat(data.mainHall);
                else if (data.hall !== undefined) mainHall = parseFloat(data.hall);
            }
            if (!isNaN(outdoor) && !isNaN(mainHall)) {
                lastKnownTemps = { outdoor, mainHall };
            }
        }
    } catch (e) {
        console.warn('[DOME TEMPS] Background sync warning:', e.message);
    }
}
setInterval(refreshDomeManagementTemps, 2 * 60 * 1000);
refreshDomeManagementTemps();

// REST Endpoints
app.get('/api/devices', (req, res) => {
    res.json({ now: Date.now(), deviceStatus: buildDeviceStatusMap() });
});

app.get('/api/state', (req, res) => {
    const ua = String(req.headers['user-agent'] || '');
    const vMatch = ua.match(/NovaRemoteLegacyKiosk\/(\d+)\.(\d+)/);
    recordKioskHeartbeat(req, ua, vMatch);
    const verNum = vMatch ? (parseInt(vMatch[1], 10) * 100 + parseInt(vMatch[2], 10)) : 0;
    const isLegacyKioskV13 = ua.includes('NovaRemoteLegacyKiosk') && verNum < 105 && !ua.includes('v1.5') && !ua.includes('v1.6') && !ua.includes('v1.7') && !ua.includes('v1.8');
    const needsLegacyVideoFallback = ua.includes('NovaRemoteLegacyKiosk') && verNum < 106 && !ua.includes('v1.6') && !ua.includes('v1.7') && !ua.includes('v1.8');
    const needsValdTemplateFallback = ua.includes('NovaRemoteLegacyKiosk') && verNum < 108 && !ua.includes('v1.8');
    if ((isLegacyKioskV13 || needsLegacyVideoFallback || needsValdTemplateFallback) && gymRenderer && state.screens) {
        const clonedScreens = {};
        for (const sid in state.screens) {
            const sc = state.screens[sid];
            const pl = Array.isArray(sc.playlist) ? sc.playlist.map(item => {
                if (!item) return item;
                let out = item;
                if (isLegacyKioskV13 && GYM_SLIDE_TYPES.has(item.type)) {
                    out = {
                        ...item,
                        type: 'image',
                        filename: gymRenderer.getGymRenderFilename(item.type, state.gymConfig, lastKnownTemps)
                    };
                } else if (needsValdTemplateFallback && item.type === 'vald_wellness') {
                    out = { ...item, type: 'image', filename: 'vald_legacy_static.jpg' };
                } else if (needsLegacyVideoFallback && item.type === 'video') {
                    if (String(item.name || '').toLowerCase().includes('vald')) {
                        // Single static lightweight 720x1280 JPEG (cached once, zero 5s CPU spikes, zero VideoView!)
                        out = {
                            ...item,
                            type: 'image',
                            filename: 'vald_legacy_static.jpg'
                        };
                    } else {
                        // Never invoke broken VideoView on legacy APK <= v1.5
                        out = { ...item, scheduleEnd: '2000-01-01T00:00' };
                    }
                }
                if (out.enabled === false) {
                    out = { ...out, scheduleEnd: '2000-01-01T00:00' };
                }
                return out;
            }) : [];
            clonedScreens[sid] = { ...sc, playlist: pl };
        }
        return res.json({ ...state, screens: clonedScreens });
    }
    res.json(state);
});

app.get('/api/gym-config', (req, res) => {
    res.json(state.gymConfig || getDefaultGymConfig());
});

app.post('/api/gym-config', (req, res) => {
    if (req.body && typeof req.body === 'object') {
        state.gymConfig = { ...getDefaultGymConfig(), ...state.gymConfig, ...req.body };
        saveState();
        broadcastGlobalState();
        for (let sid in state.screens) {
            broadcastScreenState(sid);
        }
        return res.json({ success: true, gymConfig: state.gymConfig });
    }
    res.status(400).json({ error: 'Invalid gym config payload' });
});

app.get('/api/swakopmund-weather', (req, res) => {
    res.json(cachedSwakopmundWeather);
});

// Get temperatures endpoint
app.get('/api/temps', async (req, res) => {
    const mockTemps = { outdoor: 17.5, mainHall: 21.0 };
    if (state.domeManagementApiUrl) {
        try {
            let fetchUrl = state.domeManagementApiUrl;
            // Auto-append /api/state if only the domain is provided
            if (fetchUrl.endsWith('.com') || fetchUrl.endsWith('.com/')) {
                fetchUrl = fetchUrl.replace(/\/$/, '') + '/api/state';
            }
            
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 8000);
            const response = await fetch(fetchUrl, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (response.ok) {
                const data = await response.json();
                
                // Parse from the building management stateCache structure if present
                let outdoor = mockTemps.outdoor;
                let mainHall = mockTemps.mainHall;
                
                if (data.utilities) {
                    outdoor = data.utilities.outside_temp !== undefined ? data.utilities.outside_temp : outdoor;
                    mainHall = data.utilities.hall_temp !== undefined ? data.utilities.hall_temp : mainHall;
                } else {
                    outdoor = data.outdoor !== undefined ? data.outdoor : (data.out !== undefined ? data.out : outdoor);
                    mainHall = data.mainHall !== undefined ? data.mainHall : (data.hall !== undefined ? data.hall : mainHall);
                }
                
                lastKnownTemps = { outdoor: parseFloat(outdoor), mainHall: parseFloat(mainHall) };
                return res.json({ outdoor, mainHall });
            }
        } catch (e) {
            console.warn('Could not fetch from Dome Management API, returning fallbacks:', e.message);
        }
    }
    res.json(mockTemps);
});

// Get temperature history endpoint
app.get('/api/temps/history', async (req, res) => {
    if (!state.domeManagementApiUrl) {
        return res.json([]);
    }
    
    try {
        let fetchUrl = state.domeManagementApiUrl;
        if (fetchUrl.endsWith('.com') || fetchUrl.endsWith('.com/')) {
            fetchUrl = fetchUrl.replace(/\/$/, '') + '/api/utilities/history?requester=Shaun';
        } else {
            fetchUrl = fetchUrl.replace(/\/$/, '') + '/api/utilities/history?requester=Shaun';
        }
        
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        const response = await fetch(fetchUrl, { signal: controller.signal });
        clearTimeout(timeoutId);
        
        if (response.ok) {
            const data = await response.json();
            if (Array.isArray(data)) {
                const hallTemps = data
                    .filter(item => item.key === 'hall_temp' && item.value !== undefined)
                    .map(item => ({
                        time: item.timestamp,
                        value: parseFloat(item.value)
                    }));
                return res.json(hallTemps.slice(-144)); // last 24 hours (10 min intervals)
            }
        }
    } catch (e) {
        console.warn('Could not fetch temperature history from Dome API:', e.message);
    }
    
    // Fallback Mock data
    const mockHistory = [];
    const now = Date.now();
    for (let i = 24 * 6; i >= 0; i--) {
        const time = new Date(now - i * 10 * 60 * 1000);
        const hour = time.getHours();
        const baseHallTemp = 18.4 + 1.5 * Math.sin((hour - 8) * Math.PI / 12);
        mockHistory.push({
            time: time.toISOString().replace('T', ' ').substring(0, 19),
            value: parseFloat((baseHallTemp + Math.sin(i / 10) * 0.5).toFixed(1))
        });
    }
    res.json(mockHistory);
});

// Save playlist endpoint
app.post('/api/playlists/save', (req, res) => {
    const { name, screenId } = req.body;
    const sid = screenId || 'default';
    if (!name) {
        return res.status(400).json({ error: 'Playlist name is required' });
    }
    
    ensureScreenExists(sid);
    const existingIndex = state.savedPlaylists.findIndex(p => p.name.toLowerCase() === name.toLowerCase());
    const playlistCopy = JSON.parse(JSON.stringify(state.screens[sid].playlist));
    
    if (existingIndex !== -1) {
        state.savedPlaylists[existingIndex].playlist = playlistCopy;
    } else {
        state.savedPlaylists.push({ name, playlist: playlistCopy });
    }
    
    saveState();
    broadcastGlobalState();
    res.json({ success: true, savedPlaylists: state.savedPlaylists });
});

// Load playlist endpoint
app.post('/api/playlists/load/:name', (req, res) => {
    const name = req.params.name;
    const screenId = req.query.screenId || 'default';
    
    ensureScreenExists(screenId);
    const saved = state.savedPlaylists.find(p => p.name.toLowerCase() === name.toLowerCase());
    
    if (!saved) {
        return res.status(404).json({ error: 'Playlist not found' });
    }
    
    state.screens[screenId].playlist = JSON.parse(JSON.stringify(saved.playlist));
    state.screens[screenId].currentIndex = state.screens[screenId].playlist.length > 0 ? 0 : -1;
    const autoPlay = req.query.autoPlay === '1' || req.query.autoPlay === 'true';
    state.screens[screenId].isPlaying = autoPlay;
    if (autoPlay) {
        state.screens[screenId].isBlackout = false;
    }
    state.screens[screenId].activeLayoutName = saved.name;
    
    saveState();
    broadcastGlobalState();
    broadcastScreenState(screenId);
    if (autoPlay) {
        armScreenSlideTimer(screenId);
    }
    res.json({ success: true, playlist: state.screens[screenId].playlist });
});

// Delete playlist endpoint
app.delete('/api/playlists/:name', (req, res) => {
    const name = req.params.name;
    const index = state.savedPlaylists.findIndex(p => p.name.toLowerCase() === name.toLowerCase());
    
    if (index === -1) {
        return res.status(404).json({ error: 'Playlist not found' });
    }
    
    state.savedPlaylists.splice(index, 1);
    saveState();
    broadcastGlobalState();
    res.json({ success: true, savedPlaylists: state.savedPlaylists });
});

// Export state JSON endpoint
app.get('/api/export-state', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename=novaremote-state.json');
    res.send(JSON.stringify(state, null, 2));
});

// Import state JSON endpoint
app.post('/api/import-state', (req, res) => {
    try {
        const importedData = req.body;
        if (!importedData || typeof importedData !== 'object') {
            return res.status(400).json({ error: 'Invalid JSON state payload' });
        }
        
        if (importedData.screens) {
            state.screens = { ...state.screens, ...importedData.screens };
        }
        if (Array.isArray(importedData.savedPlaylists)) {
            state.savedPlaylists = importedData.savedPlaylists;
        }
        if (Array.isArray(importedData.mediaLibrary)) {
            const existingIds = new Set(state.mediaLibrary.map(m => m.id));
            importedData.mediaLibrary.forEach(m => {
                if (!existingIds.has(m.id)) {
                    state.mediaLibrary.push(m);
                }
            });
        }
        if (importedData.screenConfig) {
            state.screenConfig = { ...state.screenConfig, ...importedData.screenConfig };
        }
        
        saveState();
        broadcastGlobalState();
        for (let sid in state.screens) {
            broadcastScreenState(sid);
        }
        res.json({ success: true, state });
    } catch (e) {
        res.status(500).json({ error: 'Failed to import state: ' + e.message });
    }
});

// File Upload endpoint (adds to Global Media Library)
app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }
    
    const fileType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
    const newItem = {
        id: 'media-' + Date.now(),
        name: req.file.originalname,
        filename: req.file.filename,
        type: fileType
    };

    state.mediaLibrary.push(newItem);
    
    saveState();
    broadcastGlobalState();
    res.json({ success: true, item: newItem });
});

// Delete global media library item
app.delete('/api/library/:id', (req, res) => {
    const id = req.params.id;
    const index = state.mediaLibrary.findIndex(item => item.id === id);
    
    if (index !== -1) {
        const item = state.mediaLibrary[index];
        const filePath = path.join(uploadsDir, item.filename);
        
        // Delete file from disk
        if (fs.existsSync(filePath)) {
            try {
                fs.unlinkSync(filePath);
            } catch (e) {
                console.error('Error deleting file:', filePath, e);
            }
        }
        
        // Remove item from global library
        state.mediaLibrary.splice(index, 1);

        // Also clean up references in all screen playlists!
        for (let sid in state.screens) {
            const screen = state.screens[sid];
            const pIndex = screen.playlist.findIndex(p => p.filename === item.filename);
            if (pIndex !== -1) {
                screen.playlist.splice(pIndex, 1);
                // Adjust current index
                if (screen.playlist.length === 0) {
                    screen.currentIndex = -1;
                    screen.isPlaying = false;
                } else if (screen.currentIndex >= screen.playlist.length) {
                    screen.currentIndex = screen.playlist.length - 1;
                }
                broadcastScreenState(sid);
            }
        }
        
        saveState();
        broadcastGlobalState();
        res.json({ success: true });
    } else {
        res.status(404).json({ error: 'Media not found in library' });
    }
});

// Spotify OAuth Endpoints
app.post('/api/spotify/exchange', async (req, res) => {
    const { code, client_id, client_secret, redirect_uri, screenId } = req.body;
    if (!code || !client_id || !client_secret || !redirect_uri) {
        return res.status(400).json({ error: 'Missing parameters' });
    }

    const sid = screenId || 'default';
    ensureScreenExists(sid);

    try {
        const authHeader = 'Basic ' + Buffer.from(client_id + ':' + client_secret).toString('base64');
        const params = new URLSearchParams();
        params.append('grant_type', 'authorization_code');
        params.append('code', code);
        params.append('redirect_uri', redirect_uri);

        const response = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: params.toString()
        });

        const data = await response.json();
        if (response.status === 200 && data.access_token) {
            const currentConf = state.screens[sid].spotifyConfig;
            state.screens[sid].spotifyConfig = {
                accessToken: data.access_token,
                refreshToken: data.refresh_token || (currentConf ? currentConf.refreshToken : ''),
                tokenExpiry: Date.now() + (data.expires_in * 1000),
                clientId: client_id,
                clientSecret: client_secret,
                wasPlayingBeforeBlackout: (currentConf ? currentConf.wasPlayingBeforeBlackout : false),
                lastDeviceId: (currentConf ? currentConf.lastDeviceId : '')
            };
            saveState();
            console.log(`[SPOTIFY-SERVER] Successfully exchanged and saved Spotify config for screen: ${sid}`);
        }
        res.status(response.status).json(data);
    } catch (error) {
        console.error('Error exchanging Spotify code:', error);
        res.status(500).json({ error: 'Internal Server Error', details: error.message });
    }
});

app.post('/api/spotify/refresh', async (req, res) => {
    const { refresh_token, client_id, client_secret, screenId } = req.body;
    if (!refresh_token || !client_id || !client_secret) {
        return res.status(400).json({ error: 'Missing parameters' });
    }

    const sid = screenId || 'default';
    ensureScreenExists(sid);

    try {
        const authHeader = 'Basic ' + Buffer.from(client_id + ':' + client_secret).toString('base64');
        const params = new URLSearchParams();
        params.append('grant_type', 'refresh_token');
        params.append('refresh_token', refresh_token);

        const response = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: params.toString()
        });

        const data = await response.json();
        if (response.status === 200 && data.access_token) {
            const currentConf = state.screens[sid].spotifyConfig;
            state.screens[sid].spotifyConfig = {
                ...currentConf,
                accessToken: data.access_token,
                refreshToken: data.refresh_token || (currentConf ? currentConf.refreshToken : ''),
                tokenExpiry: Date.now() + (data.expires_in * 1000),
                clientId: client_id,
                clientSecret: client_secret
            };
            saveState();
            console.log(`[SPOTIFY-SERVER] Successfully refreshed and saved Spotify config for screen: ${sid}`);
        }
        res.status(response.status).json(data);
    } catch (error) {
        console.error('Error refreshing Spotify token:', error);
        res.status(500).json({ error: 'Internal Server Error', details: error.message });
    }
});

// Spotify Server-Side playback control helpers
async function getOrRefreshSpotifyToken(screenId) {
    const sid = screenId || 'default';
    const screen = state.screens[sid];
    if (!screen || !screen.spotifyConfig || !screen.spotifyConfig.refreshToken) return null;
    const { accessToken, tokenExpiry, refreshToken, clientId, clientSecret } = screen.spotifyConfig;

    // Check if expired or expiring within 60s
    if (Date.now() + 60000 > tokenExpiry) {
        console.log(`[SPOTIFY-SERVER] Token expiring soon for screen ${sid}. Refreshing on server...`);
        try {
            const authHeader = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
            const params = new URLSearchParams();
            params.append('grant_type', 'refresh_token');
            params.append('refresh_token', refreshToken);

            const response = await fetch('https://accounts.spotify.com/api/token', {
                method: 'POST',
                headers: {
                    'Authorization': authHeader,
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: params.toString()
            });

            if (response.status === 200) {
                const data = await response.json();
                screen.spotifyConfig.accessToken = data.access_token;
                screen.spotifyConfig.tokenExpiry = Date.now() + (data.expires_in * 1000);
                if (data.refresh_token) {
                    screen.spotifyConfig.refreshToken = data.refresh_token;
                }
                saveState();
                console.log(`[SPOTIFY-SERVER] Token refreshed successfully for screen ${sid}.`);
                return screen.spotifyConfig.accessToken;
            } else {
                console.error(`[SPOTIFY-SERVER] Failed to refresh token for screen ${sid}. Status:`, response.status);
                return null;
            }
        } catch (error) {
            console.error(`[SPOTIFY-SERVER] Error refreshing token for screen ${sid}:`, error);
            return null;
        }
    }
    return accessToken;
}

async function spotifyServerAction(screenId, action) {
    const sid = screenId || 'default';
    const screen = state.screens[sid];
    if (!screen || !screen.spotifyConfig) {
        console.log(`[SPOTIFY-SERVER] Spotify is not configured for screen ${sid}, skipping blackout action:`, action);
        return;
    }
    const token = await getOrRefreshSpotifyToken(sid);
    if (!token) {
        console.log(`[SPOTIFY-SERVER] No valid token for screen ${sid}, cannot perform action:`, action);
        return;
    }

    if (action === 'pause') {
        console.log(`[SPOTIFY-SERVER] Sending Pause request to Spotify for screen ${sid}...`);
        try {
            // First check if currently playing to decide whether to resume on wake
            const playingRes = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            let wasPlaying = false;
            let currentDeviceId = screen.spotifyConfig.lastDeviceId;

            if (playingRes.status === 200) {
                const playingData = await playingRes.json();
                wasPlaying = !!(playingData && playingData.is_playing);
            }
            
            // Get active devices to save device ID
            const devicesRes = await fetch('https://api.spotify.com/v1/me/player/devices', {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (devicesRes.status === 200) {
                const devicesData = await devicesRes.json();
                if (devicesData && devicesData.devices) {
                    const activeDev = devicesData.devices.find(d => d.is_active);
                    if (activeDev) {
                        currentDeviceId = activeDev.id;
                    }
                }
            }

            // Perform Pause request
            const pauseRes = await fetch('https://api.spotify.com/v1/me/player/pause', {
                method: 'PUT',
                headers: { 'Authorization': `Bearer ${token}` }
            });

            console.log(`[SPOTIFY-SERVER] Pause response status for screen ${sid}:`, pauseRes.status);
            // If it succeeds (204) OR if it was already playing according to API, mark wasPlaying as true
            const finalWasPlaying = (pauseRes.status === 204) || wasPlaying;
            screen.spotifyConfig.wasPlayingBeforeBlackout = finalWasPlaying;
            if (currentDeviceId) {
                screen.spotifyConfig.lastDeviceId = currentDeviceId;
            }
            saveState();
            console.log(`[SPOTIFY-SERVER] Screen ${sid} saved wasPlayingBeforeBlackout = ${finalWasPlaying}, deviceId = ${currentDeviceId}`);
        } catch (err) {
            console.error(`[SPOTIFY-SERVER] Error during auto-pause for screen ${sid}:`, err);
        }
    } else if (action === 'resume') {
        if (!screen.spotifyConfig.wasPlayingBeforeBlackout) {
            console.log(`[SPOTIFY-SERVER] Spotify was not playing before blackout for screen ${sid}, skipping resume.`);
            return;
        }

        console.log(`[SPOTIFY-SERVER] Sending Resume request to Spotify for screen ${sid}...`);
        try {
            const deviceId = screen.spotifyConfig.lastDeviceId;
            let resumeRes;
            if (deviceId) {
                console.log(`[SPOTIFY-SERVER] Resuming on device ID ${deviceId} for screen ${sid}...`);
                // Call Transfer Playback with play = true to wake it up
                resumeRes = await fetch('https://api.spotify.com/v1/me/player', {
                    method: 'PUT',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ device_ids: [deviceId], play: true })
                });
            } else {
                console.log(`[SPOTIFY-SERVER] Resuming on default active device for screen ${sid}...`);
                resumeRes = await fetch('https://api.spotify.com/v1/me/player/play', {
                    method: 'PUT',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
            }
            console.log(`[SPOTIFY-SERVER] Resume response status for screen ${sid}:`, resumeRes.status);
            
            // Clean up wasPlaying flag
            screen.spotifyConfig.wasPlayingBeforeBlackout = false;
            saveState();
        } catch (err) {
            console.error(`[SPOTIFY-SERVER] Error during auto-resume for screen ${sid}:`, err);
        }
    }
}


// WebSocket Handler
wss.on('connection', (ws, req) => {
    // Parse screenId from URL query string
    const urlParams = new URL(req.url, 'http://localhost');
    const rawScreenId = urlParams.searchParams.get('screenId') || 'default';
    const screenId = rawScreenId.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const isPreviewClient = urlParams.searchParams.get('preview') === '1';
    
    ws.screenId = screenId;
    ws.isPreview = isPreviewClient;
    ensureScreenExists(screenId);
    broadcastGlobalState();

    // Initial state push
    if (screenId === 'admin') {
        ws.send(JSON.stringify({ type: 'GLOBAL_STATE_UPDATE', state, activeScreens: [] })); // initial dummy
        broadcastGlobalState(); // immediate full sync
    } else {
        const screen = state.screens[screenId];
        if (screen && screen.isPlaying && !screen.isBlackout && !screenSlideTimers[screenId]) {
            armScreenSlideTimer(screenId);
        }
        ws.send(JSON.stringify({ 
            type: 'STATE_UPDATE', 
            screenId, 
            serverBootId: SERVER_BOOT_ID,
            state: screen,
            gymConfig: state.gymConfig,
            screenConfig: {
                width: screen.width || 960,
                height: screen.height || 192
            }
        }));
    }

    ws.on('close', () => {
        console.log(`[WS] Connection closed for screenId: ${screenId}`);
        broadcastGlobalState();
        // If the last live browser player disconnected while on a video slide, re-arm server fallback timer
        if (screenId && screenId !== 'admin' && !ws.isPreview) {
            const sc = state.screens[screenId];
            if (sc && sc.isPlaying && !sc.isBlackout && sc.playlist && sc.playlist[sc.currentIndex] && sc.playlist[sc.currentIndex].type === 'video') {
                armScreenSlideTimer(screenId);
            }
        }
    });

    ws.on('message', (messageString) => {
        try {
            const data = JSON.parse(messageString);

            // Fast-path heartbeat PING/PONG (no disk write or global broadcast)
            if (data.type === 'PING') {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'PONG', serverBootId: SERVER_BOOT_ID, ts: Date.now() }));
                }
                return;
            }
            
            // If the message is from Admin panel, it targets a specific screen
            const sid = (data.screenId || screenId).toLowerCase().trim().replace(/[^a-z0-9]/g, '');
            ensureScreenExists(sid);
            const screen = state.screens[sid];

            switch (data.type) {
                case 'PLAY':
                    screen.isPlaying = true;
                    if (data.index !== undefined) {
                        screen.currentIndex = data.index;
                    }
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'PAUSE':
                    screen.isPlaying = false;
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'STOP':
                    screen.isPlaying = false;
                    screen.currentIndex = screen.playlist.length > 0 ? 0 : -1;
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'NEXT':
                    const nowNext = Date.now();
                    if (!screen.lastNextTime || (nowNext - screen.lastNextTime > 2500) || data.force) {
                        screen.lastNextTime = nowNext;
                        if (screen.playlist.length > 0) {
                            const nextActive = findNextActivePlaylistIndex(screen.playlist, screen.currentIndex, 1);
                            const resolvedNext = nextActive !== -1 ? nextActive : (screen.currentIndex + 1) % screen.playlist.length;
                            if (resolvedNext !== screen.currentIndex) {
                                screen.currentIndex = resolvedNext;
                                broadcastScreenState(sid);
                                broadcastGlobalState();
                            }
                        }
                        armScreenSlideTimer(sid);
                    }
                    break;
                case 'FORCE_RELOAD':
                    const reloadMsg = JSON.stringify({ type: 'FORCE_RELOAD' });
                    wss.clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN && client.screenId === sid) {
                            client.send(reloadMsg);
                        }
                    });
                    break;
                case 'PREV':
                    const nowPrev = Date.now();
                    if (!screen.lastNextTime || (nowPrev - screen.lastNextTime > 2500) || data.force) {
                        screen.lastNextTime = nowPrev;
                        if (screen.playlist.length > 0) {
                            const prevActive = findNextActivePlaylistIndex(screen.playlist, screen.currentIndex, -1);
                            screen.currentIndex = prevActive !== -1 ? prevActive : (screen.currentIndex - 1 + screen.playlist.length) % screen.playlist.length;
                        }
                        broadcastScreenState(sid);
                        broadcastGlobalState();
                        armScreenSlideTimer(sid);
                    }
                    break;
                case 'SET_INDEX':
                    if (data.index >= 0 && data.index < screen.playlist.length) {
                        screen.currentIndex = data.index;
                    }
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'SET_VOLUME':
                    screen.volume = Math.max(0.0, Math.min(1.0, data.volume));
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'SET_BLACKOUT':
                    screen.isBlackout = !!data.value;
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    if (screen.isBlackout) {
                        spotifyServerAction(sid, 'pause');
                    } else {
                        spotifyServerAction(sid, 'resume');
                        armScreenSlideTimer(sid);
                    }
                    break;
                case 'UPDATE_TICKER':
                    screen.ticker = { ...screen.ticker, ...data.ticker };
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'UPDATE_SCREEN_CONFIG':
                    screen.width = data.config.width || screen.width;
                    screen.height = data.config.height || screen.height;
                    saveState();
                    broadcastGlobalState();
                    broadcastScreenState(sid);
                    break;
                case 'UPDATE_DURATION':
                    const item = screen.playlist.find(p => p.id === data.id);
                    if (item) {
                        if (item.type === 'video') {
                            const vDur = parseInt(data.duration);
                            item.duration = (!isNaN(vDur) && vDur > 0) ? vDur : null;
                        } else {
                            item.duration = Math.max(1, parseInt(data.duration) || 10);
                        }
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'TOGGLE_ITEM_ENABLED':
                    const toggleItem = screen.playlist.find(p => p.id === data.id);
                    if (toggleItem) {
                        toggleItem.enabled = data.enabled !== undefined ? !!data.enabled : (toggleItem.enabled === false);
                        // If the currently playing item was disabled, advance immediately to an active item
                        if (screen.currentIndex >= 0 && screen.playlist[screen.currentIndex] && screen.playlist[screen.currentIndex].id === toggleItem.id && toggleItem.enabled === false) {
                            const nextValid = findNextActivePlaylistIndex(screen.playlist, screen.currentIndex, 1);
                            if (nextValid !== -1) screen.currentIndex = nextValid;
                        }
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'ADD_GYM_SLIDE': {
                    const gymType = ['gym_hub', 'gym_schedule', 'gym_spotlight', 'gym_essentials', 'vald_wellness'].includes(data.gymType)
                        ? data.gymType
                        : 'gym_hub';
                    const gymTitles = {
                        gym_hub: 'Live Gym Hub',
                        gym_schedule: "Today's Class Schedule",
                        gym_spotlight: 'Gym Motivation Spotlight',
                        gym_essentials: 'Gym Floor Essentials & Promo',
                        vald_wellness: 'The Dome Wellness — VALD Performance'
                    };
                    const newGymSlide = {
                        id: gymType + '-' + Date.now() + '-' + Math.round(Math.random() * 100),
                        name: data.name || gymTitles[gymType],
                        type: gymType,
                        duration: Math.max(5, parseInt(data.duration) || 20),
                        enabled: true
                    };
                    screen.playlist.push(newGymSlide);
                    if (screen.currentIndex === -1) {
                        screen.currentIndex = 0;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                }
                case 'UPDATE_GYM_CONFIG':
                    if (data.gymConfig && typeof data.gymConfig === 'object') {
                        state.gymConfig = { ...getDefaultGymConfig(), ...state.gymConfig, ...data.gymConfig };
                        saveState();
                        broadcastGlobalState();
                        for (let targetId in state.screens) {
                            broadcastScreenState(targetId);
                        }
                    }
                    break;
                case 'ADD_LIVE_INFO_SLIDE':
                    const newLiveInfo = {
                        id: 'liveinfo-' + Date.now(),
                        name: 'Live Clock & Outdoor Temp',
                        type: 'live_info',
                        duration: parseInt(data.duration) || 15,
                        showLogo: true,
                        showTime: true,
                        showDate: true,
                        showTemp: true,
                        bgTheme: 'gym_motion'
                    };
                    screen.playlist.push(newLiveInfo);
                    if (screen.currentIndex === -1) {
                        screen.currentIndex = 0;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'UPDATE_LIVE_INFO_SETTINGS':
                    const infoItem = screen.playlist.find(p => p.id === data.id);
                    if (infoItem && infoItem.type === 'live_info') {
                        infoItem.showLogo = data.showLogo !== undefined ? !!data.showLogo : (infoItem.showLogo !== undefined ? infoItem.showLogo : true);
                        infoItem.showTime = data.showTime !== undefined ? !!data.showTime : (infoItem.showTime !== undefined ? infoItem.showTime : true);
                        infoItem.showDate = data.showDate !== undefined ? !!data.showDate : (infoItem.showDate !== undefined ? infoItem.showDate : true);
                        infoItem.showTemp = data.showTemp !== undefined ? !!data.showTemp : (infoItem.showTemp !== undefined ? infoItem.showTemp : true);
                        infoItem.bgTheme = data.bgTheme !== undefined ? data.bgTheme : (infoItem.bgTheme || 'gym_motion');
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'ADD_COASTAL_WEATHER_SLIDE':
                    const newCoastalWeather = {
                        id: 'coastal-' + Date.now(),
                        name: 'Coastal Weather & Wind Tracker',
                        type: 'coastal_weather',
                        duration: parseInt(data.duration) || 15,
                        fogStatus: 'Morning Fog Clearing',
                        windSpeed: '14 kts SSW',
                        humidity: '78%',
                        uvIndex: 'UV 4 (Moderate)',
                        showWind: true,
                        showFog: true,
                        showHumidity: true,
                        showUv: true,
                        bgTheme: 'ocean_motion'
                    };
                    screen.playlist.push(newCoastalWeather);
                    if (screen.currentIndex === -1) {
                        screen.currentIndex = 0;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'UPDATE_COASTAL_WEATHER_SETTINGS':
                    const coastalItem = screen.playlist.find(p => p.id === data.id);
                    if (coastalItem && coastalItem.type === 'coastal_weather') {
                        if (data.fogStatus !== undefined && data.fogStatus !== null) coastalItem.fogStatus = data.fogStatus;
                        if (data.windSpeed !== undefined && data.windSpeed !== null) coastalItem.windSpeed = data.windSpeed;
                        if (data.humidity !== undefined && data.humidity !== null) coastalItem.humidity = data.humidity;
                        if (data.uvIndex !== undefined && data.uvIndex !== null) coastalItem.uvIndex = data.uvIndex;
                        if (data.showWind !== undefined && data.showWind !== null) coastalItem.showWind = !!data.showWind;
                        if (data.showFog !== undefined && data.showFog !== null) coastalItem.showFog = !!data.showFog;
                        if (data.showHumidity !== undefined && data.showHumidity !== null) coastalItem.showHumidity = !!data.showHumidity;
                        if (data.showUv !== undefined && data.showUv !== null) coastalItem.showUv = !!data.showUv;
                        if (data.bgTheme !== undefined && data.bgTheme !== null) coastalItem.bgTheme = data.bgTheme;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'ADD_TEMP_SLIDE':
                    const newTemp = {
                        id: 'temp-' + Date.now(),
                        name: 'Dome Live Temperatures',
                        type: 'temp',
                        duration: parseInt(data.duration) || 15,
                        label1: 'Outdoor Temperature',
                        label2: 'Main Hall Temperature',
                        showGraph: true,
                        historyHours: 6,
                        bgTheme: 'dome'
                    };
                    screen.playlist.push(newTemp);
                    if (screen.currentIndex === -1) {
                        screen.currentIndex = 0;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'UPDATE_TEMP_LABELS':
                    const tempItem = screen.playlist.find(p => p.id === data.id);
                    if (tempItem && tempItem.type === 'temp') {
                        tempItem.label1 = data.label1 || 'Outdoor Temperature';
                        tempItem.label2 = data.label2 || 'Main Hall Temperature';
                        tempItem.showGraph = data.showGraph !== undefined ? !!data.showGraph : tempItem.showGraph;
                        tempItem.boldFont = data.boldFont !== undefined ? !!data.boldFont : tempItem.boldFont;
                        tempItem.historyHours = data.historyHours !== undefined ? parseInt(data.historyHours) : (tempItem.historyHours || 24);
                        tempItem.bgTheme = data.bgTheme !== undefined ? data.bgTheme : (tempItem.bgTheme || 'dome');
                        tempItem.layoutOrder = data.layoutOrder !== undefined ? data.layoutOrder : (tempItem.layoutOrder || 'outdoor-logo-hall');
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'ADD_WELCOME_SLIDE':
                    const newWelcome = {
                        id: 'welcome-' + Date.now(),
                        name: 'Conference Welcome',
                        type: 'welcome',
                        duration: parseInt(data.duration) || 15,
                        topEyebrow: data.topEyebrow || 'WELCOME TO',
                        title: data.title || 'THE DOME',
                        subtitle: data.subtitle || 'NAMIBIA • CORPORATE SUMMIT 2026',
                        subSubtitle: data.subSubtitle || '',
                        room: data.room || '',
                        leftDir: data.leftDir || '',
                        rightDir: data.rightDir || '',
                        bgTheme: data.bgTheme || 'gala-gold',
                        showDomeLogo: data.showDomeLogo !== undefined ? !!data.showDomeLogo : false,
                        showConfLogo: data.showConfLogo !== undefined ? !!data.showConfLogo : false,
                        showArrows: data.showArrows !== undefined ? !!data.showArrows : false
                    };
                    screen.playlist.push(newWelcome);
                    if (screen.currentIndex === -1) {
                        screen.currentIndex = 0;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'UPDATE_WELCOME_SETTINGS':
                    const welcomeItem = screen.playlist.find(p => p.id === data.id);
                    if (welcomeItem && welcomeItem.type === 'welcome') {
                        if (data.topEyebrow !== undefined) welcomeItem.topEyebrow = data.topEyebrow;
                        welcomeItem.title = data.title !== undefined ? data.title : (welcomeItem.title || 'WELCOME');
                        welcomeItem.subtitle = data.subtitle !== undefined ? data.subtitle : (welcomeItem.subtitle || '');
                        welcomeItem.subSubtitle = data.subSubtitle !== undefined ? data.subSubtitle : (welcomeItem.subSubtitle || '');
                        welcomeItem.room = data.room !== undefined ? data.room : (welcomeItem.room || '');
                        welcomeItem.leftDir = data.leftDir !== undefined ? data.leftDir : (welcomeItem.leftDir || '');
                        welcomeItem.rightDir = data.rightDir !== undefined ? data.rightDir : (welcomeItem.rightDir || '');
                        welcomeItem.bgTheme = data.bgTheme !== undefined ? data.bgTheme : (welcomeItem.bgTheme || 'blue');
                        welcomeItem.showDomeLogo = data.showDomeLogo !== undefined ? !!data.showDomeLogo : (welcomeItem.showDomeLogo !== undefined ? welcomeItem.showDomeLogo : true);
                        welcomeItem.showConfLogo = data.showConfLogo !== undefined ? !!data.showConfLogo : (welcomeItem.showConfLogo !== undefined ? welcomeItem.showConfLogo : true);
                        welcomeItem.showArrows = data.showArrows !== undefined ? !!data.showArrows : (welcomeItem.showArrows !== undefined ? welcomeItem.showArrows : true);
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'ADD_LIBRARY_ITEM_TO_PLAYLIST':
                    const libItem = state.mediaLibrary.find(l => l.id === data.libraryId);
                    if (libItem) {
                        const playlistItem = {
                            id: 'item-' + Date.now() + '-' + Math.round(Math.random() * 1000),
                            name: libItem.name,
                            filename: libItem.filename,
                            type: libItem.type,
                            duration: libItem.type === 'image' ? 10 : null
                        };
                        screen.playlist.push(playlistItem);
                        if (screen.currentIndex === -1) {
                            screen.currentIndex = 0;
                        }
                        saveState();
                        broadcastScreenState(sid);
                        broadcastGlobalState();
                        armScreenSlideTimer(sid);
                    }
                    break;
                case 'REMOVE_PLAYLIST_ITEM':
                    const pIndex = screen.playlist.findIndex(p => p.id === data.id);
                    if (pIndex !== -1) {
                        screen.playlist.splice(pIndex, 1);
                        if (screen.playlist.length === 0) {
                            screen.currentIndex = -1;
                            screen.isPlaying = false;
                        } else if (screen.currentIndex >= screen.playlist.length) {
                            screen.currentIndex = screen.playlist.length - 1;
                        }
                        saveState();
                        broadcastScreenState(sid);
                        broadcastGlobalState();
                        armScreenSlideTimer(sid);
                    }
                    break;
                case 'REORDER_PLAYLIST':
                    if (Array.isArray(data.newOrder)) {
                        const reordered = [];
                        data.newOrder.forEach(id => {
                            const pItem = screen.playlist.find(p => p.id === id);
                            if (pItem) reordered.push(pItem);
                        });
                        screen.playlist = reordered;
                        saveState();
                        broadcastScreenState(sid);
                        broadcastGlobalState();
                        armScreenSlideTimer(sid);
                    }
                    break;
                case 'SET_DOME_API_URL':
                    state.domeManagementApiUrl = data.url;
                    break;
                case 'REMOTE_PC_CONTROL':
                    const controlAction = data.action;
                    const targetSid = data.targetScreenId || 'default';
                    const { exec } = require('child_process');
                    if (controlAction === 'launch') {
                        const targetScreen = state.screens[targetSid] || {};
                        const configWidth = targetScreen.width || (state.screenConfig ? state.screenConfig.width : 960);
                        const configHeight = targetScreen.height || (state.screenConfig ? state.screenConfig.height : 192);
                        const url = `http://localhost:${PORT}/player.html?screenId=${targetSid}&width=${configWidth}&height=${configHeight}`;
                        console.log(`[REMOTE] Launching player browser for screen "${targetSid}" at: ${url}`);
                        exec(`start chrome --start-fullscreen "${url}"`, (err) => {
                            if (err) {
                                console.warn('[REMOTE] Chrome launch failed, trying Edge...');
                                exec(`start msedge --start-fullscreen "${url}"`, (err2) => {
                                    if (err2) {
                                        console.warn('[REMOTE] Edge launch failed, trying default system browser...');
                                        exec(`start "${url}"`);
                                    }
                                });
                            }
                        });
                    } else if (controlAction === 'close') {
                        console.log('[REMOTE] Closing player browsers on host PC...');
                        exec('taskkill /F /IM chrome.exe', (err) => {
                            if (err) console.warn('[REMOTE] Failed to taskkill chrome.exe:', err.message);
                            exec('taskkill /F /IM msedge.exe', (err2) => {
                                if (err2) console.warn('[REMOTE] Failed to taskkill msedge.exe:', err2.message);
                            });
                        });
                    }
                    break;
                case 'UPDATE_VIDEO_SOUND':
                    const videoItem = screen.playlist.find(p => p.id === data.id);
                    if (videoItem && videoItem.type === 'video') {
                        videoItem.muted = !data.sound;
                    }
                    broadcastScreenState(sid);
                    break;
                case 'TOGGLE_SIDE_INFO':
                    const sideInfoItem = screen.playlist.find(p => p.id === data.id);
                    if (sideInfoItem && (sideInfoItem.type === 'image' || sideInfoItem.type === 'video')) {
                        sideInfoItem.showSideInfo = !!data.showSideInfo;
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    break;
                case 'UPDATE_ITEM_SCHEDULE':
                    const schedItem = screen.playlist.find(p => p.id === data.id);
                    if (schedItem) {
                        schedItem.scheduleStart = (data.scheduleStart || '').trim();
                        schedItem.scheduleEnd = (data.scheduleEnd || '').trim();
                    }
                    saveState();
                    broadcastScreenState(sid);
                    broadcastGlobalState();
                    armScreenSlideTimer(sid);
                    break;
                case 'ADD_SCHEDULED_EVENT':
                    if (!Array.isArray(state.scheduledEvents)) state.scheduledEvents = [];
                    if (data.startDateTime && data.playlistName) {
                        const newEv = {
                            id: 'ev-' + Date.now() + '-' + Math.round(Math.random() * 1000),
                            title: (data.title || data.playlistName || 'Scheduled Event').trim(),
                            screenId: data.targetScreenId || sid || 'default',
                            playlistName: data.playlistName,
                            startDateTime: data.startDateTime.trim(),
                            endDateTime: (data.endDateTime || '').trim(),
                            endAction: data.endAction || 'blackout',
                            status: 'scheduled',
                            snapshots: {}
                        };
                        state.scheduledEvents.push(newEv);
                        state.scheduledEvents.sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || ''));
                        saveState();
                        evaluateScheduledEvents();
                        broadcastGlobalState();
                    }
                    break;
                case 'DELETE_SCHEDULED_EVENT':
                    if (Array.isArray(state.scheduledEvents)) {
                        state.scheduledEvents = state.scheduledEvents.filter(ev => ev.id !== data.id);
                        saveState();
                        broadcastGlobalState();
                    }
                    break;
                case 'UPDATE_BLACKOUT_SCHEDULE':
                    screen.blackoutSchedule = {
                        enabled: !!data.enabled,
                        days: data.days || {}
                    };
                    // Reset lastScheduledState so that it triggers evaluation immediately
                    screen.lastScheduledState = null;
                    broadcastScreenState(sid);
                    break;
                case 'RENAME_SCREEN':
                    if (data.name && typeof data.name === 'string' && data.name.trim()) {
                        screen.name = data.name.trim();
                        saveState();
                        broadcastScreenState(sid);
                        broadcastGlobalState();
                    }
                    break;
                case 'DELETE_SCREEN':
                    // Prevent deleting default screen
                    const delId = data.id || data.targetScreenId;
                    if (delId && delId !== 'default') {
                        delete state.screens[delId];
                    }
                    break;
                case 'SPOTIFY_SYNC_DEVICE':
                    if (screen.spotifyConfig) {
                        screen.spotifyConfig.lastDeviceId = data.deviceId;
                    }
                    break;
                case 'SPOTIFY_DISCONNECT':
                    screen.spotifyConfig = null;
                    break;
            }
            
            saveState();
            broadcastGlobalState();
        } catch (e) {
            console.error('Error handling WebSocket message:', e);
        }
    });
});

// Fallback HTML router
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Event Scene Scheduler Evaluator (Idea 1)
function evaluateScheduledEvents() {
    if (!Array.isArray(state.scheduledEvents) || state.scheduledEvents.length === 0) return false;
    const { dateTimeStr: nowStr } = getWindhoekNowInfo();
    let changed = false;

    const getTargetScreenIds = (targetSid) => {
        if (targetSid === 'all') {
            return Object.keys(state.screens).filter(k => k !== 'admin');
        }
        return state.screens[targetSid] ? [targetSid] : [];
    };

    for (const ev of state.scheduledEvents) {
        if (ev.status === 'completed') continue;

        const targetSids = getTargetScreenIds(ev.screenId);

        // 1. Activate scheduled event when start time arrives
        if (ev.status === 'scheduled' && ev.startDateTime && nowStr >= ev.startDateTime) {
            if (ev.endDateTime && nowStr >= ev.endDateTime) {
                ev.status = 'completed';
                changed = true;
                continue;
            }

            console.log(`[EVENT SCHEDULER] Activating event "${ev.title}" (${ev.playlistName}) on [${targetSids.join(', ')}] at ${nowStr}`);
            ev.snapshots = ev.snapshots || {};

            for (const targetSid of targetSids) {
                const sc = state.screens[targetSid];
                if (!sc) continue;

                // Save snapshot for 'revert'
                ev.snapshots[targetSid] = {
                    playlist: JSON.parse(JSON.stringify(sc.playlist || [])),
                    activeLayoutName: sc.activeLayoutName || '',
                    isBlackout: !!sc.isBlackout
                };

                if (ev.playlistName === '__BLACKOUT__') {
                    sc.isBlackout = true;
                    sc.lastScheduledState = true;
                    spotifyServerAction(targetSid, 'pause');
                    broadcastScreenState(targetSid);
                } else {
                    const saved = state.savedPlaylists.find(p => p.name.toLowerCase() === ev.playlistName.toLowerCase());
                    if (saved) {
                        sc.playlist = JSON.parse(JSON.stringify(saved.playlist));
                        sc.currentIndex = sc.playlist.length > 0 ? 0 : -1;
                        sc.isPlaying = sc.playlist.length > 0;
                        sc.isBlackout = false;
                        sc.lastScheduledState = false;
                        sc.activeLayoutName = saved.name;
                        spotifyServerAction(targetSid, 'resume');
                        broadcastScreenState(targetSid);
                        armScreenSlideTimer(targetSid);
                    }
                }
            }

            ev.status = 'active';
            changed = true;
        }

        // 2. End active event when endDateTime is reached
        if (ev.status === 'active' && ev.endDateTime && nowStr >= ev.endDateTime) {
            console.log(`[EVENT SCHEDULER] Ending event "${ev.title}" with action "${ev.endAction}" on [${targetSids.join(', ')}] at ${nowStr}`);
            for (const targetSid of targetSids) {
                const sc = state.screens[targetSid];
                if (!sc) continue;

                if (ev.endAction === 'blackout') {
                    sc.isBlackout = true;
                    sc.lastScheduledState = true;
                    spotifyServerAction(targetSid, 'pause');
                    broadcastScreenState(targetSid);
                } else if (ev.endAction === 'revert') {
                    const snap = ev.snapshots && ev.snapshots[targetSid];
                    if (snap && Array.isArray(snap.playlist)) {
                        sc.playlist = JSON.parse(JSON.stringify(snap.playlist));
                        sc.currentIndex = sc.playlist.length > 0 ? 0 : -1;
                        sc.isPlaying = sc.playlist.length > 0;
                        sc.isBlackout = false;
                        sc.activeLayoutName = snap.activeLayoutName || '';
                        broadcastScreenState(targetSid);
                        armScreenSlideTimer(targetSid);
                    }
                } else if (ev.endAction && ev.endAction.startsWith('playlist:')) {
                    const nextName = ev.endAction.slice('playlist:'.length);
                    const nextSaved = state.savedPlaylists.find(p => p.name.toLowerCase() === nextName.toLowerCase());
                    if (nextSaved) {
                        sc.playlist = JSON.parse(JSON.stringify(nextSaved.playlist));
                        sc.currentIndex = sc.playlist.length > 0 ? 0 : -1;
                        sc.isPlaying = sc.playlist.length > 0;
                        sc.isBlackout = false;
                        sc.activeLayoutName = nextSaved.name;
                        broadcastScreenState(targetSid);
                        armScreenSlideTimer(targetSid);
                    }
                }
            }

            ev.status = 'completed';
            changed = true;
        }
    }

    return changed;
}

// Blackout + Event + Per-Item Expiry scheduler check (runs every 10 seconds in Africa/Windhoek time)
setInterval(() => {
    try {
        const { dateTimeStr: nowDateTimeStr, timeStr: currentTime, weekdayStr, currentDay } = getWindhoekNowInfo();

        let stateChanged = evaluateScheduledEvents();

        // Determine which screens currently have an active non-blackout Scheduled Event OR an explicitly scheduled playlist item (overrides weekly blackout!)
        const activeEventOverrideScreens = new Set();
        if (Array.isArray(state.scheduledEvents)) {
            for (const ev of state.scheduledEvents) {
                if (ev.status === 'active' && ev.playlistName !== '__BLACKOUT__') {
                    if (ev.screenId === 'all') {
                        Object.keys(state.screens).forEach(k => activeEventOverrideScreens.add(k));
                    } else {
                        activeEventOverrideScreens.add(ev.screenId);
                    }
                }
            }
        }
        for (let sid in state.screens) {
            const sc = state.screens[sid];
            if (sc && Array.isArray(sc.playlist)) {
                const hasActiveTimedItem = sc.playlist.some(item =>
                    (item && (item.scheduleStart || item.scheduleEnd) && isPlaylistItemActive(item, nowDateTimeStr))
                );
                if (hasActiveTimedItem) {
                    activeEventOverrideScreens.add(sid);
                }
            }
        }

        for (let sid in state.screens) {
            const screen = state.screens[sid];
            if (activeEventOverrideScreens.has(sid)) {
                continue; // Do not let weekly blackout interrupt an active Scheduled Event!
            }
            if (screen.blackoutSchedule && screen.blackoutSchedule.enabled) {
                const days = screen.blackoutSchedule.days || {};
                
                // Get today's and yesterday's schedules
                const todaySched = days[currentDay];
                const yesterdaySched = days[(currentDay + 6) % 7];

                let shouldBeBlackout = false;

                // 1. Check today's schedule
                if (todaySched && todaySched.enabled) {
                    const { onTime, offTime } = todaySched;
                    if (onTime && offTime) {
                        if (onTime < offTime) {
                            if (currentTime >= onTime && currentTime < offTime) {
                                shouldBeBlackout = true;
                            }
                        } else {
                            // Overnight schedule: from onTime to midnight
                            if (currentTime >= onTime) {
                                shouldBeBlackout = true;
                            }
                        }
                    }
                }

                // 2. Check yesterday's schedule (if it crossed midnight)
                if (yesterdaySched && yesterdaySched.enabled) {
                    const { onTime, offTime } = yesterdaySched;
                    if (onTime && offTime && onTime > offTime) {
                        // Overnight schedule: from midnight to offTime
                        if (currentTime < offTime) {
                            shouldBeBlackout = true;
                        }
                    }
                }

                if (screen.lastScheduledState !== shouldBeBlackout) {
                    console.log(`[SCHEDULE] Toggling blackout for screen "${sid}" to ${shouldBeBlackout} (Current time: ${currentTime}, Day: ${weekdayStr})`);
                    screen.isBlackout = shouldBeBlackout;
                    screen.lastScheduledState = shouldBeBlackout;
                    stateChanged = true;
                    broadcastScreenState(sid);
                    
                    // Trigger Spotify server action on schedule-driven blackout change
                    if (shouldBeBlackout) {
                        spotifyServerAction(sid, 'pause');
                    } else {
                        spotifyServerAction(sid, 'resume');
                        armScreenSlideTimer(sid);
                    }
                }
            }
        }

        // Continuous Watchdog + Per-Item Expiry Check (Idea 2)
        // Always enforce item schedule windows — even when paused or blacked out — so an expired event slide NEVER remains stuck on screen!
        for (let sid in state.screens) {
            const sc = state.screens[sid];
            if (sc && sc.playlist && sc.playlist.length > 0) {
                const currentIdx = (sc.currentIndex >= 0 && sc.currentIndex < sc.playlist.length) ? sc.currentIndex : 0;
                const currentItem = sc.playlist[currentIdx];

                if (currentItem && !isPlaylistItemActive(currentItem, nowDateTimeStr)) {
                    const nextValid = findNextActivePlaylistIndex(sc.playlist, currentIdx, 1, nowDateTimeStr);
                    if (nextValid !== -1 && nextValid !== currentIdx) {
                        console.log(`[ITEM SCHEDULE] Skipping expired/out-of-window item "${currentItem.name}" on "${sid}" -> index ${nextValid}`);
                        sc.currentIndex = nextValid;
                        stateChanged = true;
                        broadcastScreenState(sid);
                        if (sc.isPlaying && !sc.isBlackout) {
                            armScreenSlideTimer(sid);
                        }
                        continue;
                    } else if (nextValid === -1) {
                        // All items in playlist are currently expired/outside their window: broadcast so player shows Standby instead of stale event
                        broadcastScreenState(sid);
                    }
                }

                if (sc.isPlaying && !sc.isBlackout && !screenSlideTimers[sid]) {
                    if (currentItem && currentItem.type !== 'video') {
                        console.log(`[WATCHDOG] Re-arming inactive slide timer for screen "${sid}" on item "${currentItem.name}"`);
                        armScreenSlideTimer(sid);
                    }
                }
            }
        }

        if (stateChanged) {
            saveState();
            broadcastGlobalState();
        }
    } catch (err) {
        console.error('Error running blackout schedule check:', err);
    }
}, 10000);

server.listen(PORT, '0.0.0.0', () => {
    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: "Africa/Windhoek",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    });
    console.log(`=========================================`);
    console.log(` NovaRemote Server is running!`);
    console.log(` Current Namibia time: ${formatter.format(new Date())}`);
    console.log(` Web Admin Dashboard: http://localhost:${PORT}/`);
    console.log(` Remote Access:       http://<your-pc-ip>:${PORT}/`);
    console.log(` Player Screen:       http://localhost:${PORT}/player.html`);
    console.log(`=========================================`);
});
