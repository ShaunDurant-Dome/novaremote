const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Resvg } = require('@resvg/resvg-js');
const jpeg = require('jpeg-js');

const W = 1080;
const H = 1920;
const LEGACY_RENDER_W = 720; // Renders crisp 720x1280 opaque JPEG (~85KB, 1.8MB RGB_565 on Android 4.2.2 vs 8.3MB RGBA PNG!)

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_FULL = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const MONTH_FULL = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Load bundled Roboto TTF fonts once (guarantees razor-sharp rendering on Render Linux!)
const fontsDir = path.join(__dirname, 'fonts');
const fontFiles = ['Roboto-Regular.ttf', 'Roboto-Bold.ttf', 'Roboto-Black.ttf']
    .map(f => path.join(fontsDir, f))
    .filter(p => fs.existsSync(p));

// Load official Dome Gym white logo once as data URI
let logoGymWhiteDataUri = '';
try {
    const logoPath = path.join(__dirname, 'public', 'logo_gym_white.png');
    if (fs.existsSync(logoPath)) {
        logoGymWhiteDataUri = 'data:image/png;base64,' + fs.readFileSync(logoPath).toString('base64');
    }
} catch (e) {
    console.warn('[GYM RENDERER] Could not load logo_gym_white.png:', e.message);
}

// Small in-memory LRU cache of rendered PNG buffers (max 24 items)
const pngCache = new Map();

function escXml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function trunc(s, maxChars) {
    const str = String(s == null ? '' : s).trim();
    if (str.length <= maxChars) return str;
    return str.slice(0, Math.max(1, maxChars - 1)).trim() + '…';
}

function getWindhoekDateParts() {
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
    const m = {};
    for (const p of parts) m[p.type] = p.value;
    let hr = parseInt(m.hour || '0', 10);
    if (hr === 24) hr = 0;
    const min = parseInt(m.minute || '0', 10);
    const yyyy = parseInt(m.year || '2026', 10);
    const mm = parseInt(m.month || '1', 10);
    const dd = parseInt(m.day || '1', 10);
    const dt = new Date(yyyy, mm - 1, dd);
    const dateISO = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    const timeStr = `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    return { dt, dateISO, timeStr, nowMins: hr * 60 + min };
}

function toISO(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function timeToMins(t) {
    const sp = String(t || '00:00').split(':').map(Number);
    return (sp[0] || 0) * 60 + (sp[1] || 0);
}

function resolveGymContext(gymConfig, temps) {
    const cfg = gymConfig || {};
    const defHrs = cfg.defaultHours || { weekday: '05:30 – 20:00', saturday: '07:00 – 16:00', sunday: '08:00 – 14:00' };
    const overrides = cfg.dateOverrides || {};
    const classesByDay = cfg.classesByDay || {};
    const { dt, dateISO, timeStr, nowMins } = getWindhoekDateParts();

    const dow = dt.getDay();
    const dayKey = DAY_NAMES[dow];
    const dateLong = `${DAY_FULL[dow]}, ${dt.getDate()} ${MONTH_FULL[dt.getMonth()]}`;
    const dateShort = `${dayKey.toUpperCase()}, ${dt.getDate()} ${MONTH_SHORT[dt.getMonth()].toUpperCase()}`;

    const getHoursFor = (iso, dObj) => {
        if (overrides[iso]) return overrides[iso];
        const d = dObj.getDay();
        if (d === 0) return { type: 'normal', hours: defHrs.sunday || '08:00 – 14:00', label: 'Sunday Hours' };
        if (d === 6) return { type: 'normal', hours: defHrs.saturday || '07:00 – 16:00', label: 'Saturday Hours' };
        return { type: 'normal', hours: defHrs.weekday || '05:30 – 20:00', label: 'Mon–Fri Hours' };
    };

    const todayInfo = getHoursFor(dateISO, dt);

    let nextOpen = { dayKey: 'Mon', label: 'Soon', hours: defHrs.weekday || '05:30 – 20:00' };
    for (let i = 1; i <= 14; i++) {
        const nd = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + i);
        const ni = getHoursFor(toISO(nd), nd);
        if (ni.type !== 'closed') {
            nextOpen = {
                dayKey: DAY_NAMES[nd.getDay()],
                label: `${DAY_NAMES[nd.getDay()]}, ${nd.getDate()} ${MONTH_SHORT[nd.getMonth()]}`,
                hours: ni.hours
            };
            break;
        }
    }

    const upcoming = [];
    for (let i = 0; i <= 30 && upcoming.length < 3; i++) {
        const ud = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + i);
        const ov = overrides[toISO(ud)];
        if (ov && (ov.type === 'closed' || ov.type === 'special')) {
            upcoming.push({
                shortDate: `${ud.getDate()} ${MONTH_SHORT[ud.getMonth()]}`,
                type: ov.type,
                hours: ov.hours || '',
                label: ov.label || (ov.type === 'closed' ? 'Closed' : 'Special Hours')
            });
        }
    }

    const classes = (classesByDay[dayKey] || []).slice();
    let activeIdx = -1;
    let nextIdx = -1;
    classes.forEach((c, idx) => {
        const st = timeToMins(c.time);
        const dur = parseInt(c.duration, 10) || 45;
        if (nowMins >= st && nowMins < st + dur) activeIdx = idx;
        else if (nowMins < st && nextIdx === -1) nextIdx = idx;
    });

    const outNum = temps && temps.outdoor != null ? parseFloat(temps.outdoor) : 21.0;
    const hallNum = temps && temps.mainHall != null ? parseFloat(temps.mainHall) : 22.0;
    const outdoorTemp = `${outNum.toFixed(1)}°C`;
    const hallTemp = `${hallNum.toFixed(1)}°C`;
    const outdoorBucket = Math.round(outNum * 2) / 2;
    const hallBucket = Math.round(hallNum * 2) / 2;

    return { cfg, dt, dateISO, timeStr, dayKey, dateLong, dateShort, todayInfo, nextOpen, upcoming, classes, activeIdx, nextIdx, outdoorTemp, hallTemp, outdoorBucket, hallBucket };
}

function getGymRenderFilename(slideType, gymConfig, temps) {
    const ctx = resolveGymContext(gymConfig, temps);
    const totalPages = (slideType === 'gym_schedule' && ctx.classes.length > 14) ? Math.ceil(ctx.classes.length / 12) : 1;
    const pageIdx = totalPages > 1 ? (Math.floor(Date.now() / 15000) % totalPages) : 0;

    // Smart cache key: changes ONLY when date, class NOW/NEXT state, whole-degree temp, page, or gymConfig changes!
    // Keeps Android 4.2.2 flash cache tiny (< 1MB/day) with zero stale clock!
    const payload = JSON.stringify({
        v: 2,
        t: slideType,
        d: ctx.dateISO,
        a: ctx.activeIdx,
        n: ctx.nextIdx,
        p: pageIdx,
        ot: (slideType === 'gym_hub' || slideType === 'gym_spotlight') ? ctx.outdoorBucket : '',
        ht: slideType === 'gym_hub' ? ctx.hallBucket : '',
        cfg: gymConfig || {}
    });
    const hash = crypto.createHash('md5').update(payload).digest('hex').slice(0, 10);
    return `gym_render_${slideType}_p${pageIdx}_${hash}.jpg`;
}

function svgBaseDefs() {
    return `
    <defs>
      <linearGradient id="bgRoyal" x1="0%" y1="0%" x2="25%" y2="100%">
        <stop offset="0%" stop-color="#0c2348"/>
        <stop offset="52%" stop-color="#07142b"/>
        <stop offset="100%" stop-color="#0a1d3d"/>
      </linearGradient>
      <radialGradient id="glowSky" cx="50%" cy="12%" r="46%">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glowBlue" cx="84%" cy="60%" r="48%">
        <stop offset="0%" stop-color="#2563eb" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#2563eb" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="barAccent" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ff7b00"/>
        <stop offset="55%" stop-color="#38bdf8"/>
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.1"/>
      </linearGradient>
      <linearGradient id="promoOrange" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#ff7b00"/>
        <stop offset="100%" stop-color="#ea580c"/>
      </linearGradient>
      <linearGradient id="headGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="45%" stop-color="#ffffff"/>
        <stop offset="100%" stop-color="#60a5fa"/>
      </linearGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#bgRoyal)"/>
    <rect width="${W}" height="${H}" fill="url(#glowSky)"/>
    <rect width="${W}" height="${H}" fill="url(#glowBlue)"/>`;
}

function buildHubSvg(ctx) {
    const pad = 54;
    const closed = ctx.todayInfo.type === 'closed';
    const statusHeadline = closed
        ? 'CLOSED TODAY'
        : (ctx.todayInfo.type === 'special' ? 'SPECIAL HOURS' : 'OPEN TODAY');
    const hoursBig = closed ? trunc(ctx.todayInfo.label || 'HOLIDAY', 18).toUpperCase() : ctx.todayInfo.hours;

    const featIdx = ctx.activeIdx !== -1 ? ctx.activeIdx : ctx.nextIdx;
    const feat = featIdx !== -1 ? ctx.classes[featIdx] : null;

    let botTag = '';
    let botTitle = '';
    let botSub = '';
    let botAccent = '#ff7b00';

    if (closed) {
        botAccent = '#38bdf8';
        botTag = 'HOLIDAY NOTICE  •  GYM CLOSED';
        botTitle = trunc(ctx.todayInfo.label || 'Public Holiday', 24);
        botSub = `Reopens ${ctx.nextOpen.label}  •  ${ctx.nextOpen.hours}`;
    } else if (feat) {
        botTag = (ctx.activeIdx !== -1 ? 'IN PROGRESS NOW  •  ' : 'UP NEXT  •  ') + feat.time;
        botTitle = trunc(feat.name, 28);
        const subParts = [feat.studio, feat.coach, feat.duration].filter(Boolean);
        botSub = subParts.join(' • ');
    } else {
        botTag = `OPEN TODAY  •  ${ctx.todayInfo.hours}`;
        botTitle = 'ALL TRAINING ZONES OPEN';
        botSub = '2nd Floor Gym Reception';
    }

    // Auto-fit UP NEXT subtitle (never truncate unless truly massive; gently scale font for long coach/venue lists)
    const botSubLen = botSub.length;
    const botSubFontSize = botSubLen > 60 ? 25 : (botSubLen > 48 ? 29 : 34);
    const botSubSafe = trunc(botSub, 74);

    // Format Upcoming Holiday Hours cleanly with zero cut-off (auto-scale font or 2-line wrap if 3+ long items)
    const holidayParts = ctx.upcoming.map(u => `${u.shortDate}: ${u.type === 'closed' ? 'Closed' : String(u.hours || '').replace(/\s*[\-–—]\s*/g, '–')}`);
    const holidaySingle = holidayParts.join('  •  ');
    const holidayTwoLines = holidaySingle.length > 64 && holidayParts.length >= 3;
    const holidayLine1 = holidayTwoLines ? holidayParts.slice(0, 2).join('  •  ') : holidaySingle;
    const holidayLine2 = holidayTwoLines ? holidayParts.slice(2, 4).join('  •  ') : '';
    const holidayFontSize = holidayTwoLines ? 26 : (holidaySingle.length > 58 ? 25 : (holidaySingle.length > 48 ? 27 : 29));

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      ${svgBaseDefs()}
      <!-- Dual Blue & Dome Orange Energy Waves -->
      <path d="M -40 1000 Q 270 925 540 995 T 1120 980" fill="none" stroke="#38bdf8" stroke-opacity="0.58" stroke-width="6"/>
      <path d="M -40 1055 Q 290 1125 560 1050 T 1120 1070" fill="none" stroke="#ff7b00" stroke-opacity="0.65" stroke-width="5"/>

      <!-- Big Official Dome Gym White Logo -->
      ${logoGymWhiteDataUri ? `<image href="${logoGymWhiteDataUri}" x="240" y="92" width="600" height="320" preserveAspectRatio="xMidYMid meet"/>` : ''}

      <!-- Hero Day & Live Hours -->
      <text x="540" y="535" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="76" fill="#ffffff">${escXml(DAY_FULL[ctx.dt.getDay()])}</text>
      <text x="540" y="605" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="38" letter-spacing="4" fill="#ff9433">${escXml(`${ctx.dt.getDate()} ${MONTH_FULL[ctx.dt.getMonth()]} ${ctx.dt.getFullYear()}`)}</text>

      <!-- Live Open Hours Pill -->
      <rect x="190" y="655" width="700" height="106" rx="53" fill="${closed ? '#7f1d1d' : '#102952'}" fill-opacity="0.88" stroke="${closed ? '#f87171' : '#38bdf8'}" stroke-opacity="0.65" stroke-width="3"/>
      <text x="540" y="698" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="24" letter-spacing="4" fill="${closed ? '#fca5a5' : '#7dd3fc'}">${escXml(statusHeadline)}</text>
      <text x="540" y="744" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="40" fill="#ffffff">${escXml(hoursBig)}</text>

      <!-- Outdoor & Indoor Hall Temperature Cards -->
      <rect x="${pad}" y="860" width="468" height="310" rx="34" fill="#122444" fill-opacity="0.82" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2.5"/>
      <text x="${pad + 234}" y="955" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="30" letter-spacing="4" fill="#bae6fd">OUTDOOR</text>
      <text x="${pad + 234}" y="1088" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="96" fill="#ffffff">${escXml(ctx.outdoorTemp)}</text>

      <rect x="${W - pad - 468}" y="860" width="468" height="310" rx="34" fill="#122444" fill-opacity="0.82" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2.5"/>
      <text x="${W - pad - 234}" y="955" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="30" letter-spacing="4" fill="#bae6fd">INDOOR HALL</text>
      <text x="${W - pad - 234}" y="1088" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="96" fill="#ffffff">${escXml(ctx.hallTemp)}</text>

      <!-- Bottom Up Next / Closed Card -->
      <rect x="${pad}" y="1295" width="${W - pad * 2}" height="340" rx="36" fill="#0f2344" fill-opacity="0.92" stroke="${botAccent}" stroke-opacity="0.48" stroke-width="3"/>
      <rect x="${pad}" y="1295" width="18" height="340" rx="9" fill="${botAccent}"/>
      <text x="${pad + 54}" y="1386" font-family="Roboto" font-weight="900" font-size="30" letter-spacing="3" fill="${closed ? '#7dd3fc' : '#ff9433'}">${escXml(botTag)}</text>
      <text x="${pad + 54}" y="1486" font-family="Roboto" font-weight="900" font-size="58" fill="#ffffff">${escXml(botTitle)}</text>
      <text x="${pad + 54}" y="1568" font-family="Roboto" font-weight="400" font-size="${botSubFontSize}" fill="#cbd5e1">${escXml(botSubSafe)}</text>

      <!-- Upcoming Holiday Hours Strip -->
      ${holidayParts.length ? (holidayTwoLines ? `
        <rect x="${pad}" y="1688" width="${W - pad * 2}" height="120" rx="36" fill="#ff7b00" fill-opacity="0.16" stroke="#ff7b00" stroke-opacity="0.45" stroke-width="2.5"/>
        <text x="540" y="1738" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="${holidayFontSize}" fill="#fed7aa">${escXml(holidayLine1)}</text>
        <text x="540" y="1782" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="${holidayFontSize}" fill="#fed7aa">${escXml(holidayLine2)}</text>
      ` : `
        <rect x="${pad}" y="1700" width="${W - pad * 2}" height="96" rx="48" fill="#ff7b00" fill-opacity="0.16" stroke="#ff7b00" stroke-opacity="0.45" stroke-width="2.5"/>
        <text x="540" y="1758" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="${holidayFontSize}" fill="#fed7aa">${escXml(holidaySingle)}</text>
      `) : ''}
    </svg>`;
}

function buildScheduleSvg(ctx, pageIdx) {
    const pad = 48;
    const closed = ctx.todayInfo.type === 'closed';
    const cnt = ctx.classes.length;
    const dense = !closed && cnt >= 10;
    const med = !closed && cnt >= 7 && cnt < 10;
    const totalPages = cnt > 14 ? Math.ceil(cnt / 12) : 1;
    const page = totalPages > 1 ? (pageIdx % totalPages) : 0;
    const pageLabel = totalPages > 1 ? ` (${page + 1}/${totalPages})` : '';

    let bodySvg = '';
    if (closed) {
        const upRows = ctx.upcoming.map((u, idx) => {
            const ry = 1235 + idx * 96;
            const col = u.type === 'closed' ? '#fca5a5' : '#ff9433';
            return `
              <text x="${pad + 44}" y="${ry}" font-family="Roboto" font-weight="700" font-size="34" fill="#ffffff">${escXml(trunc(`${u.shortDate}  (${u.label})`, 28))}</text>
              <text x="${W - pad - 44}" y="${ry}" text-anchor="end" font-family="Roboto" font-weight="900" font-size="34" fill="${col}">${escXml(u.type === 'closed' ? 'Closed' : u.hours)}</text>
              <line x1="${pad + 44}" y1="${ry + 28}" x2="${W - pad - 44}" y2="${ry + 28}" stroke="#ffffff" stroke-opacity="0.09" stroke-width="2"/>`;
        }).join('');

        bodySvg = `
          <!-- Compact Classy Holiday Notice -->
          <rect x="${pad}" y="460" width="${W - pad * 2}" height="310" rx="34" fill="#162c54" stroke="#f87171" stroke-opacity="0.52" stroke-width="3"/>
          <rect x="${pad}" y="460" width="16" height="310" rx="8" fill="#f87171"/>
          <text x="${pad + 50}" y="538" font-family="Roboto" font-weight="900" font-size="30" letter-spacing="3" fill="#fca5a5">GYM CLOSED TODAY</text>
          <text x="${pad + 50}" y="632" font-family="Roboto" font-weight="900" font-size="60" fill="#ffffff">${escXml(trunc(ctx.todayInfo.label || 'Public Holiday', 24))}</text>
          <text x="${pad + 50}" y="708" font-family="Roboto" font-weight="400" font-size="33" fill="#cbd5e1">No group classes today  •  Wishing you a great holiday!</text>

          <!-- Reopening Card -->
          <rect x="${pad}" y="825" width="${W - pad * 2}" height="215" rx="34" fill="#38bdf8" fill-opacity="0.14" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="3"/>
          <text x="${pad + 46}" y="902" font-family="Roboto" font-weight="900" font-size="28" letter-spacing="3" fill="#7dd3fc">WE REOPEN</text>
          <text x="${pad + 46}" y="982" font-family="Roboto" font-weight="900" font-size="50" fill="#ffffff">${escXml(ctx.nextOpen.label)}</text>
          <rect x="${W - pad - 340}" y="886" width="300" height="92" rx="22" fill="#38bdf8"/>
          <text x="${W - pad - 190}" y="946" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="36" fill="#061a36">${escXml(ctx.nextOpen.hours)}</text>

          <!-- Holiday Hours List -->
          <rect x="${pad}" y="1095" width="${W - pad * 2}" height="490" rx="34" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.13" stroke-width="2.5"/>
          <text x="${pad + 44}" y="1165" font-family="Roboto" font-weight="900" font-size="28" letter-spacing="3" fill="#93c5fd">HOLIDAY HOURS THIS MONTH</text>
          ${upRows}`;
    } else if (cnt === 0) {
        bodySvg = `<text x="540" y="960" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="42" fill="#93c5fd">No group classes scheduled today.</text>`;
    } else {
        const startIdx = totalPages > 1 ? page * 12 : 0;
        const visible = totalPages > 1 ? ctx.classes.slice(startIdx, startIdx + 12) : ctx.classes;
        const showCount = visible.length;
        const availTop = dense ? 305 : 405;
        const availBot = dense ? 1748 : 1715;
        const gap = dense ? 12 : (med ? 20 : 30);
        const maxRowH = dense ? 112 : (med ? 164 : 215);
        const calcH = Math.floor(((availBot - availTop) - gap * (showCount - 1)) / showCount);
        const rowH = Math.min(maxRowH, calcH);
        const totalBlockH = rowH * showCount + gap * (showCount - 1);
        let y = availTop + Math.max(0, Math.floor((availBot - availTop - totalBlockH) / 2));

        bodySvg = visible.map((c, localIdx) => {
            const idx = startIdx + localIdx;
            const isNow = idx === ctx.activeIdx;
            const isNext = ctx.activeIdx === -1 && idx === ctx.nextIdx;
            const hl = isNow || isNext;
            const cy = y + Math.round(rowH / 2);
            const pillW = dense ? 168 : 190;
            const pillH = Math.round(rowH * 0.64);
            const pillY = cy - Math.round(pillH / 2);
            const pillX = pad + 24;
            const textX = pillX + pillW + 28;
            const badgeReserve = hl ? 156 : 32;
            const subStr = `${c.studio || ''}${c.duration ? '  •  ' + c.duration : ''}`.trim();

            let textBlock = '';
            if (dense) {
                textBlock = `
                  <text x="${textX}" y="${cy + 11}" font-family="Roboto" font-weight="900" font-size="33" fill="#ffffff">${escXml(trunc(c.name, 22))}</text>
                  ${subStr ? `<text x="${W - pad - badgeReserve}" y="${cy + 9}" text-anchor="end" font-family="Roboto" font-weight="400" font-size="24" fill="#cbd5e1">${escXml(trunc(subStr, 32))}</text>` : ''}`;
            } else {
                const tSz = med ? 38 : 42;
                const sSz = med ? 26 : 30;
                textBlock = `
                  <text x="${textX}" y="${cy - 8}" font-family="Roboto" font-weight="900" font-size="${tSz}" fill="#ffffff">${escXml(trunc(c.name, 26))}</text>
                  <text x="${textX}" y="${cy + (med ? 30 : 38)}" font-family="Roboto" font-weight="400" font-size="${sSz}" fill="#cbd5e1">${escXml(trunc(subStr, 36))}</text>`;
            }

            const badgeSvg = (isNow || isNext) ? `
              <rect x="${W - pad - 134}" y="${cy - (dense ? 24 : 28)}" width="112" height="${dense ? 48 : 56}" rx="28" fill="${isNow ? '#ff7b00' : '#ff7b00'}" fill-opacity="${isNow ? '1' : '0.25'}" stroke="#ff7b00" stroke-width="2.5"/>
              <text x="${W - pad - 78}" y="${cy + (dense ? 8 : 10)}" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="${dense ? 22 : 26}" fill="#ffffff">${isNow ? 'NOW' : 'NEXT'}</text>` : '';

            const rowSvg = `
              <rect x="${pad}" y="${y}" width="${W - pad * 2}" height="${rowH}" rx="${dense ? 20 : 30}" fill="${hl ? '#ff7b00' : '#ffffff'}" fill-opacity="${hl ? '0.18' : '0.06'}" stroke="${hl ? '#ff7b00' : '#ffffff'}" stroke-opacity="${hl ? '1' : '0.13'}" stroke-width="${hl ? 3.5 : 2}"/>
              <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${dense ? 14 : 20}" fill="${hl ? '#ff7b00' : '#1e40af'}"/>
              <text x="${pillX + pillW / 2}" y="${cy + (dense ? 11 : 13)}" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="${dense ? 31 : 36}" fill="#ffffff">${escXml(c.time)}</text>
              ${textBlock}
              ${badgeSvg}`;
            y += rowH + gap;
            return rowSvg;
        }).join('');
    }

    const logoH = dense ? 130 : 170;
    const titleY = dense ? 245 : 328;
    const barY = dense ? 268 : 356;
    const footY = dense ? 1775 : 1755;
    const footH = dense ? 98 : 112;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      ${svgBaseDefs()}
      ${logoGymWhiteDataUri ? `<image href="${logoGymWhiteDataUri}" x="${pad}" y="${dense ? 36 : 52}" width="320" height="${logoH}" preserveAspectRatio="xMinYMid meet"/>` : ''}
      <text x="${W - pad}" y="${dense ? 105 : 136}" text-anchor="end" font-family="Roboto" font-weight="900" font-size="${dense ? 40 : 48}" fill="#ffffff">${escXml(ctx.dateShort)}</text>
      <text x="${W - pad}" y="${dense ? 146 : 182}" text-anchor="end" font-family="Roboto" font-weight="700" font-size="${dense ? 26 : 30}" fill="#7dd3fc">${escXml(closed ? 'CLOSED TODAY' : 'OPEN ' + ctx.todayInfo.hours)}</text>

      <text x="${pad}" y="${titleY}" font-family="Roboto" font-weight="900" font-size="${dense ? 48 : 56}" fill="#ffffff">TODAY&apos;S CLASS SCHEDULE${escXml(pageLabel)}</text>
      <rect x="${pad}" y="${barY}" width="${W - pad * 2}" height="8" rx="4" fill="url(#barAccent)"/>

      ${bodySvg}

      <rect x="${pad}" y="${footY}" width="${W - pad * 2}" height="${footH}" rx="24" fill="#ffffff" fill-opacity="0.07" stroke="#ffffff" stroke-opacity="0.15" stroke-width="2"/>
      <text x="540" y="${footY + Math.round(footH / 2) + 10}" text-anchor="middle" font-family="Roboto" font-weight="700" font-size="${dense ? 25 : 28}" letter-spacing="2" fill="#e0f2fe">${escXml(trunc(ctx.cfg.scheduleFooter || 'BOOK YOUR SPOT AT GYM RECEPTION • 2ND FLOOR', 52))}</text>
    </svg>`;
}

function buildSpotlightSvg(ctx) {
    const pad = 54;
    const sp = ctx.cfg.spotlight || {};
    const eyebrow = sp.eyebrow || '2ND FLOOR • HIGH PERFORMANCE';
    const l1 = sp.line1 || 'TRAIN';
    const l2 = sp.line2 || 'WITH';
    const l3 = sp.line3 || 'PURPOSE';
    const pillars = (Array.isArray(sp.pillars) && sp.pillars.length >= 3)
        ? sp.pillars.slice(0, 3)
        : [{ title: 'STRENGTH', sub: 'Free Weights' }, { title: 'CARDIO', sub: 'Spin & Endurance' }, { title: 'RECOVERY', sub: 'Mobility & Stretch' }];

    const closed = ctx.todayInfo.type === 'closed';
    const leftStatus = closed
        ? `CLOSED TODAY  •  ${(ctx.todayInfo.label || 'HOLIDAY').toUpperCase()}`
        : (ctx.todayInfo.type === 'special' ? `SPECIAL HOURS  ${ctx.todayInfo.hours}` : `OPEN TODAY  ${ctx.todayInfo.hours}`);

    const cardW = 304;
    const cardGap = 30;
    const pillarsSvg = pillars.map((p, i) => {
        const x = pad + i * (cardW + cardGap);
        const accent = i === 1 ? '#ff7b00' : '#38bdf8';
        const titleCol = i === 1 ? '#ff9c40' : '#7dd3fc';
        return `
          <rect x="${x}" y="1370" width="${cardW}" height="225" rx="28" fill="#ffffff" fill-opacity="0.065" stroke="${accent}" stroke-opacity="0.45" stroke-width="2.5"/>
          <text x="${x + cardW / 2}" y="1468" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="34" fill="${titleCol}">${escXml(trunc(p.title, 13))}</text>
          <text x="${x + cardW / 2}" y="1528" text-anchor="middle" font-family="Roboto" font-weight="400" font-size="25" fill="#cbd5e1">${escXml(trunc(p.sub, 20))}</text>`;
    }).join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      ${svgBaseDefs()}
      <!-- Blue & Dome Orange Diagonal Side Beams -->
      <line x1="-10" y1="440" x2="150" y2="870" stroke="#38bdf8" stroke-width="11" stroke-opacity="0.82"/>
      <line x1="-10" y1="1300" x2="150" y2="870" stroke="#ff7b00" stroke-width="9" stroke-opacity="0.82"/>
      <line x1="1090" y1="440" x2="930" y2="870" stroke="#38bdf8" stroke-width="11" stroke-opacity="0.82"/>
      <line x1="1090" y1="1300" x2="930" y2="870" stroke="#ff7b00" stroke-width="9" stroke-opacity="0.82"/>

      <!-- Big Proud Official Dome Gym Logo -->
      ${logoGymWhiteDataUri ? `<image href="${logoGymWhiteDataUri}" x="220" y="96" width="640" height="330" preserveAspectRatio="xMidYMid meet"/>` : ''}

      <!-- Eyebrow Badge -->
      <rect x="170" y="510" width="740" height="74" rx="37" fill="#ff7b00" fill-opacity="0.16" stroke="#ff7b00" stroke-opacity="0.48" stroke-width="2.5"/>
      <text x="540" y="558" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="30" letter-spacing="4" fill="#ff9c40">${escXml(trunc(eyebrow, 34))}</text>

      <!-- Giant Stacked Headline -->
      <text x="540" y="790" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="162" fill="url(#headGrad)">${escXml(l1)}</text>
      <text x="540" y="975" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="162" fill="url(#headGrad)">${escXml(l2)}</text>
      <text x="540" y="1160" text-anchor="middle" font-family="Roboto" font-weight="900" font-size="162" fill="url(#headGrad)">${escXml(l3)}</text>

      <!-- 3 Athletic Zone Pillars -->
      ${pillarsSvg}

      <!-- Clean Single-Line Status Bar -->
      <rect x="${pad}" y="1700" width="${W - pad * 2}" height="122" rx="32" fill="#091830" stroke="${closed ? '#f87171' : '#ff7b00'}" stroke-opacity="0.55" stroke-width="3"/>
      <text x="${pad + 42}" y="1773" font-family="Roboto" font-weight="900" font-size="31" fill="${closed ? '#fca5a5' : '#e0f2fe'}">${escXml(trunc(leftStatus, 32))}</text>
      <text x="${W - pad - 42}" y="1773" text-anchor="end" font-family="Roboto" font-weight="900" font-size="31" fill="#ff9c40">${escXml(`${ctx.dateShort}  •  ${ctx.outdoorTemp}`)}</text>
    </svg>`;
}

function svgEssIcon(name, x, y, stroke) {
    const c = name === 'nosmoking' ? '#f87171' : (stroke || '#38bdf8');
    const map = {
        towel: `<path d="M4 5h16M6 5v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V5M6 15h12M6 18h12"/>`,
        dumbbell: `<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>`,
        water: `<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>`,
        nosmoking: `<circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/><path d="M7 13h7v2H7z"/><path d="M16 13h1.5v2H16z"/><path d="M16.5 10.5c0-1 .8-1.5.8-2.5"/>`,
        shoe: `<path d="M3 16h18v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2z"/><path d="M4 16l1.5-6.5L9 11l3-3 3.5 3.5L19 13l1.5 3"/>`,
        lock: `<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>`,
        headphones: `<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>`,
        nocamera: `<circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/><rect x="7" y="9" width="10" height="6" rx="1.2"/>`,
        alert: `<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>`,
        wifi: `<path d="M5 12.55a11 11 0 0 1 14.08 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/>`,
        heart: `<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"/>`,
        calendar: `<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>`
    };
    const inner = map[name] || map.dumbbell;
    return `<g transform="translate(${x}, ${y}) scale(2.6)" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
}

function buildEssentialsSvg(ctx) {
    const pad = 48;
    const ess = ctx.cfg.essentials || {};
    const defCards = [
        { icon: 'towel', title: 'BRING A TOWEL', desc: 'Please wipe down equipment' },
        { icon: 'dumbbell', title: 'RE-RACK WEIGHTS', desc: 'Keep training zones clear' },
        { icon: 'water', title: 'STAY HYDRATED', desc: 'Refill station by reception' },
        { icon: 'nosmoking', title: 'NO SMOKING OR VAPING', desc: 'Strictly prohibited inside The Dome' },
        { icon: 'shoe', title: 'PROPER GYM ATTIRE', desc: 'Closed athletic shoes required' }
    ];
    const srcCards = Array.isArray(ess.cards) ? ess.cards : [];
    const cards = [];
    for (let i = 0; i < 5; i++) {
        cards.push(srcCards[i] || defCards[i]);
    }

    // Full-height 2x3 grid (6 cards total: 5 editable + 1 live Hours & Holidays!) — ZERO empty void!
    const cw = 478;
    const ch = 352;
    const gap = 28;
    const topY = 398;
    const coords = [
        [pad, topY],
        [pad + cw + gap, topY],
        [pad, topY + ch + gap],
        [pad + cw + gap, topY + ch + gap],
        [pad, topY + (ch + gap) * 2],
        [pad + cw + gap, topY + (ch + gap) * 2]
    ];

    const wrap2 = (text, maxLine) => {
        const words = String(text || '').trim().split(/\s+/);
        let l1 = '', l2 = '';
        for (const w of words) {
            if (!l1) l1 = w;
            else if ((l1 + ' ' + w).length <= maxLine) l1 += ' ' + w;
            else if (!l2) l2 = w;
            else if ((l2 + ' ' + w).length <= maxLine) l2 += ' ' + w;
            else { l2 = trunc(l2 + ' ' + w, maxLine); break; }
        }
        return [l1, l2];
    };

    const cardsSvg = cards.map((c, i) => {
        const [x, y] = coords[i];
        const isWarn = c.icon === 'nosmoking' || c.icon === 'alert' || c.icon === 'nocamera';
        const strokeCol = isWarn ? '#f87171' : '#ffffff';
        const strokeOp = isWarn ? '0.45' : '0.14';
        const fillCol = isWarn ? '#ef4444' : '#ffffff';
        const fillOp = isWarn ? '0.11' : '0.065';
        const [d1, d2] = wrap2(c.desc, 26);
        return `
          <rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="32" fill="${fillCol}" fill-opacity="${fillOp}" stroke="${strokeCol}" stroke-opacity="${strokeOp}" stroke-width="2.5"/>
          ${svgEssIcon(c.icon, x + 36, y + 36, isWarn ? '#f87171' : '#38bdf8')}
          <text x="${x + 36}" y="${y + 184}" font-family="Roboto" font-weight="900" font-size="33" fill="${isWarn ? '#fecaca' : '#ffffff'}">${escXml(trunc(c.title, 21))}</text>
          <text x="${x + 36}" y="${y + 236}" font-family="Roboto" font-weight="400" font-size="26" fill="#cbd5e1">${escXml(d1)}</text>
          ${d2 ? `<text x="${x + 36}" y="${y + 272}" font-family="Roboto" font-weight="400" font-size="26" fill="#cbd5e1">${escXml(d2)}</text>` : ''}`;
    }).join('');

    const [hx, hy] = coords[5];
    const closed = ctx.todayInfo.type === 'closed';
    const todayLine = closed ? `Closed (${ctx.todayInfo.label || 'Holiday'})` : `Today: ${ctx.todayInfo.hours}`;
    const upSvg = ctx.upcoming.slice(0, 2).map((u, idx) => {
        const uy = hy + 258 + idx * 42;
        const col = u.type === 'closed' ? '#fca5a5' : '#fed7aa';
        return `<text x="${hx + 36}" y="${uy}" font-family="Roboto" font-weight="700" font-size="24" fill="${col}">• ${escXml(trunc(`${u.shortDate}: ${u.type === 'closed' ? 'Closed' : u.hours}`, 28))}</text>`;
    }).join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      ${svgBaseDefs()}
      ${logoGymWhiteDataUri ? `<image href="${logoGymWhiteDataUri}" x="${pad}" y="44" width="310" height="156" preserveAspectRatio="xMinYMid meet"/>` : ''}
      <text x="${W - pad}" y="124" text-anchor="end" font-family="Roboto" font-weight="900" font-size="46" fill="#ffffff">${escXml(ctx.dateShort)}</text>
      <text x="${W - pad}" y="168" text-anchor="end" font-family="Roboto" font-weight="700" font-size="28" fill="#7dd3fc">2ND FLOOR</text>

      <text x="${pad}" y="308" font-family="Roboto" font-weight="900" font-size="56" fill="#ffffff">GYM FLOOR ESSENTIALS</text>
      <rect x="${pad}" y="334" width="${W - pad * 2}" height="8" rx="4" fill="url(#barAccent)"/>

      ${cardsSvg}

      <!-- Card 6: Live Hours & Holidays -->
      <rect x="${hx}" y="${hy}" width="${cw}" height="${ch}" rx="32" fill="#ff7b00" fill-opacity="0.14" stroke="#ff7b00" stroke-opacity="0.52" stroke-width="3"/>
      ${svgEssIcon('calendar', hx + 36, hy + 32, '#ff9433')}
      <text x="${hx + 36}" y="${hy + 158}" font-family="Roboto" font-weight="900" font-size="33" fill="#ff9433">HOURS &amp; HOLIDAYS</text>
      <text x="${hx + 36}" y="${hy + 204}" font-family="Roboto" font-weight="700" font-size="26" fill="${closed ? '#fca5a5' : '#ffffff'}">${escXml(trunc(todayLine, 28))}</text>
      <line x1="${hx + 36}" y1="${hy + 224}" x2="${hx + cw - 36}" y2="${hy + 224}" stroke="#ffffff" stroke-opacity="0.16" stroke-width="2"/>
      ${upSvg}

      <!-- Bottom Dome Orange Promo Banner -->
      <rect x="${pad}" y="1605" width="${W - pad * 2}" height="245" rx="36" fill="url(#promoOrange)"/>
      <text x="${pad + 44}" y="1708" font-family="Roboto" font-weight="900" font-size="40" fill="#ffffff">${escXml(trunc(ess.promoTitle || 'PERSONAL TRAINING & BIOMECHANICS', 34))}</text>
      <text x="${pad + 44}" y="1776" font-family="Roboto" font-weight="700" font-size="30" fill="#ffffff" fill-opacity="0.94">${escXml(trunc(ess.promoSub || 'Ask at 2nd Floor Gym Reception Today', 44))}</text>
      <g transform="translate(${W - pad - 102}, 1698) scale(2.4)" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></g>
    </svg>`;
}

function renderGymSlideImage(slideType, gymConfig, temps, pageIdx = 0, cacheKey = '', format = 'jpg') {
    if (cacheKey && pngCache.has(cacheKey)) {
        return pngCache.get(cacheKey);
    }
    const ctx = resolveGymContext(gymConfig, temps);
    let svg;
    if (slideType === 'gym_schedule') svg = buildScheduleSvg(ctx, pageIdx);
    else if (slideType === 'gym_spotlight') svg = buildSpotlightSvg(ctx);
    else if (slideType === 'gym_essentials') svg = buildEssentialsSvg(ctx);
    else svg = buildHubSvg(ctx);

    const targetW = format === 'jpg' ? LEGACY_RENDER_W : W;
    const resvg = new Resvg(svg, {
        fitTo: { mode: 'width', value: targetW },
        font: {
            fontFiles,
            loadSystemFonts: false,
            defaultFontFamily: 'Roboto'
        }
    });
    const rendered = resvg.render();
    let outBuf;
    if (format === 'jpg') {
        outBuf = jpeg.encode({
            data: rendered.pixels,
            width: rendered.width,
            height: rendered.height
        }, 86).data;
    } else {
        outBuf = rendered.asPng();
    }
    if (cacheKey) {
        if (pngCache.size >= 24) {
            const firstKey = pngCache.keys().next().value;
            pngCache.delete(firstKey);
        }
        pngCache.set(cacheKey, outBuf);
    }
    return outBuf;
}

module.exports = {
    getGymRenderFilename,
    renderGymSlidePng: (t, cfg, temps, p, k) => renderGymSlideImage(t, cfg, temps, p, k, 'png'),
    renderGymSlideImage
};
