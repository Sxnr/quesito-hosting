// Genera los SVG animados del README (botones flotantes, títulos, tarjetas…).
// Uso: node docs/readme/generar.mjs   (no necesita dependencias)
// El banner (banner.svg) y modules.svg se editan a mano.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));
const CATS = join(OUT, '../../frontend/src/assets/quesicat');

const C = {
  bg1: '#1d150c', bg2: '#0f0b07', line: '#ff9f1c', orange: '#ff9f1c', amber: '#f59e0b',
  yellow: '#ffd23f', deep: '#b45309', cream: '#fff4e0', muted: '#cbb79a', dark: '#1a1208',
};
const SANS = "'Segoe UI',Ubuntu,'Helvetica Neue',Arial,sans-serif";
const MONO = "'JetBrains Mono','Fira Code',Consolas,'Courier New',monospace";

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const catUri = (n) => `data:image/webp;base64,${readFileSync(join(CATS, `${n}.webp`)).toString('base64')}`;

// Ancho aproximado de un texto (sirve para centrar y medir píldoras).
function tw(text, size, bold = true) {
  let w = 0;
  for (const ch of text) {
    if ('il.,:;\'|!·ı'.includes(ch)) w += 0.28;
    else if (ch === ' ') w += 0.3;
    else if ('mwMW'.includes(ch)) w += 0.85;
    else if (/[A-ZÁÉÍÓÚÑ]/.test(ch)) w += 0.66;
    else w += 0.55;
  }
  return w * size * (bold ? 1.06 : 1);
}

const BASE_CSS = `
.f{animation:flota 4s ease-in-out infinite both}
.s{animation:sombra 4s ease-in-out infinite both;transform-box:fill-box;transform-origin:center}
.g{animation:brillo 4s ease-in-out infinite both}
@keyframes flota{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@keyframes sombra{0%,100%{transform:scaleX(1);opacity:.32}50%{transform:scaleX(.82);opacity:.16}}
@keyframes brillo{0%,100%{stroke-opacity:.35}50%{stroke-opacity:.9}}
@keyframes huella{0%,100%{opacity:0}20%,60%{opacity:1}}
@keyframes aparece{0%{opacity:0;transform:translateY(6px)}6%,92%{opacity:1;transform:none}100%{opacity:0}}
@keyframes parpadeo{0%,49%{opacity:1}50%,100%{opacity:0}}
@keyframes zz{0%{opacity:0;transform:translate(0,0)}30%{opacity:1}100%{opacity:0;transform:translate(14px,-34px)}}
@keyframes recorre{0%{transform:translateX(0)}100%{transform:translateX(var(--d))}}
@keyframes mueve{0%,100%{transform:rotate(-10deg)}50%{transform:rotate(10deg)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

function svg(w, h, body, extraCss = '', defs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
<style>${BASE_CSS}${extraCss}</style>
<defs>
<linearGradient id="grad" x1="0" x2="1"><stop offset="0" stop-color="${C.orange}"/><stop offset="1" stop-color="${C.yellow}"/></linearGradient>
<linearGradient id="gradD" x1="0" x2="1"><stop offset="0" stop-color="${C.deep}"/><stop offset="1" stop-color="${C.orange}"/></linearGradient>
<linearGradient id="card" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.bg1}"/><stop offset="1" stop-color="${C.bg2}"/></linearGradient>
<radialGradient id="halo"><stop offset="0" stop-color="${C.orange}" stop-opacity=".45"/><stop offset="1" stop-color="${C.orange}" stop-opacity="0"/></radialGradient>
<g id="paw"><ellipse cx="0" cy="4" rx="6.5" ry="5.5"/><ellipse cx="-7" cy="-4" rx="2.6" ry="3.4"/><ellipse cx="-2.5" cy="-8" rx="2.6" ry="3.4"/><ellipse cx="2.5" cy="-8" rx="2.6" ry="3.4"/><ellipse cx="7" cy="-4" rx="2.6" ry="3.4"/></g>
${defs}
</defs>
${body}
</svg>
`;
}

// Íconos de trazo (24×24).
const ICON = {
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  down: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  term: '<path d="M4 6l6 6-6 6M12 18h8"/>',
  gear: '<circle cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  plug: '<path d="M8 3v5M16 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
};
const icon = (name, x, y, s = 1, color = C.cream, sw = 2) =>
  `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</g>`;

const files = {};

// ── Botones flotantes ──────────────────────────────────────────────────────────
function boton(id, label, ico, { primary = true, delay = 0 } = {}) {
  const size = 17;
  const w = Math.round(64 + tw(label, size) + 26);
  const h = 66;
  const fill = primary ? 'url(#gradD)' : C.bg1;
  const txt = primary ? C.cream : C.cream;
  const body = `
<ellipse class="s" cx="${w / 2}" cy="${h - 6}" rx="${w / 2 - 18}" ry="4" fill="#000" style="animation-delay:${delay}s"/>
<g class="f" style="animation-delay:${delay}s">
  <rect x="3" y="6" width="${w - 6}" height="48" rx="24" fill="${fill}"/>
  <rect class="g" x="3" y="6" width="${w - 6}" height="48" rx="24" fill="none" stroke="${C.yellow}" stroke-width="1.5" style="animation-delay:${delay}s"/>
  <rect x="14" y="13" width="34" height="34" rx="17" fill="${primary ? 'rgba(26,18,8,.28)' : 'rgba(255,159,28,.16)'}"/>
  ${icon(ico, 21, 20, 0.83, primary ? C.cream : C.orange)}
  <text x="58" y="36" font-family="${SANS}" font-size="${size}" font-weight="700" fill="${txt}">${esc(label)}</text>
</g>`;
  files[`btn-${id}.svg`] = svg(w, h, body);
}

boton('web', 'quesitohosting.shop', 'globe', { delay: 0 });
boton('guia', 'Guía del servidor', 'book', { primary: false, delay: 0.5 });
boton('roadmap', 'Roadmap', 'map', { primary: false, delay: 1 });
boton('instalar', 'Instalar', 'down', { delay: 1.5 });
boton('servidor', 'SERVIDOR.md', 'book', { delay: 0 });
boton('roadmap2', 'ROADMAP.md', 'map', { primary: false, delay: 0.6 });
boton('env', '.env.example', 'gear', { primary: false, delay: 1.2 });
boton('api', '/api/docs', 'plug', { primary: false, delay: 1.8 });
boton('licencia', 'Licencia MIT', 'shield', { primary: false, delay: 2.4 });

// ── Títulos de sección ──────────────────────────────────────────────────────────
function titulo(id, text, sub = '') {
  const W = 1200, H = 84;
  const tx = 96;
  const tWidth = tw(text, 30);
  let trail = '';
  const start = tx + tWidth + (sub ? tw(sub, 17, false) + 40 : 0) + 40;
  let i = 0;
  for (let x = start; x < W - 40; x += 46, i++) {
    const y = i % 2 ? 50 : 36;
    const rot = 90 + (i % 2 ? 12 : -12);
    trail += `<use href="#paw" fill="${i % 3 === 2 ? C.yellow : C.orange}" transform="translate(${x} ${y}) rotate(${rot}) scale(.75)" style="animation:huella 4s ease-in-out ${(i * 0.22).toFixed(2)}s infinite;opacity:0"/>`;
  }
  const body = `
<rect x="1" y="6" width="${W - 2}" height="${H - 12}" rx="20" fill="url(#card)"/>
<rect x="1" y="6" width="${W - 2}" height="${H - 12}" rx="20" fill="none" stroke="${C.orange}" stroke-opacity=".28"/>
<circle cx="50" cy="42" r="24" fill="url(#gradD)"/>
<g transform="translate(50 44)"><g style="animation:mueve 2.4s ease-in-out infinite;transform-origin:0 0"><use href="#paw" fill="${C.cream}" transform="scale(1.05)"/></g></g>
<text x="${tx}" y="53" font-family="${SANS}" font-size="30" font-weight="800" fill="${C.cream}">${esc(text)}</text>
${sub ? `<text x="${tx + tWidth + 18}" y="52" font-family="${SANS}" font-size="17" fill="${C.muted}">${esc(sub)}</text>` : ''}
${trail}`;
  files[`titulo-${id}.svg`] = svg(W, H, body);
}

titulo('que-es', '¿Qué es Quesito Hosting?');
titulo('incluye', 'Qué incluye', 'seis módulos en un solo panel');
titulo('ademas', 'Y además', 'para todo el panel');
titulo('funciona', 'Cómo funciona');
titulo('instalar', 'Instalación', 'Debian 12 limpio');
titulo('comando', 'El comando quesito', 'desde la terminal del servidor');
titulo('desarrollo', 'Desarrollo local');
titulo('permisos', 'Usuarios y permisos');
titulo('diseno', 'Diseño y Quesi-Cat');
titulo('stack', 'Hecho con');
titulo('estructura', 'Estructura');
titulo('docs', 'Documentación');

// ── Tarjeta de introducción ─────────────────────────────────────────────────────
{
  const W = 1200, H = 300;
  const lines = [
    [{ t: 'Un ', b: 0 }, { t: 'panel web para tu propio servidor', b: 1 }, { t: ' con el que manejas', b: 0 }],
    [{ t: 'servidores de juegos, bots, sitios y bases de datos sin tocar la terminal.', b: 0 }],
    [{ t: 'Todo corre ', b: 0 }, { t: 'nativo en Debian', b: 1 }, { t: ', sin Docker: cada servidor es un', b: 0 }],
    [{ t: 'proceso real y sus archivos viven en tu disco.', b: 0 }],
  ];
  const span = (p) => p.map((s) => `<tspan${s.b ? ` fill="${C.orange}" font-weight="700"` : ''}>${esc(s.t)}</tspan>`).join('');
  const text = lines.map((p, i) => `<text x="60" y="${86 + i * 34}" font-family="${SANS}" font-size="21" fill="${C.cream}">${span(p)}</text>`).join('\n');
  const body = `
<ellipse class="s" cx="600" cy="${H - 8}" rx="520" ry="5" fill="#000"/>
<g class="f">
<rect x="10" y="10" width="${W - 20}" height="${H - 34}" rx="26" fill="url(#card)"/>
<rect class="g" x="10" y="10" width="${W - 20}" height="${H - 34}" rx="26" fill="none" stroke="${C.orange}" stroke-width="1.5"/>
${text}
<text x="60" y="${86 + 4 * 34 + 22}" font-family="${SANS}" font-size="18" fill="${C.muted}">La mascota es <tspan fill="${C.yellow}" font-weight="700">Quesi-Cat</tspan>, dibujado a partir de Quesito, el gato de la casa.</text>
<circle cx="1015" cy="138" r="120" fill="url(#halo)"/>
<image href="${catUri('idle-1')}" x="905" y="34" width="220" height="220"/>
</g>`;
  files['intro.svg'] = svg(W, H, body);
}

// ── Tarjetas de módulos ─────────────────────────────────────────────────────────
function tarjeta(id, { cat, ico, title, tag, lines, delay = 0 }) {
  const W = 600, H = 380;
  const visual = cat
    ? `<circle cx="96" cy="94" r="66" fill="url(#halo)"/><image href="${catUri(cat)}" x="36" y="34" width="120" height="120"/>`
    : `<circle cx="96" cy="94" r="66" fill="url(#halo)"/><circle cx="96" cy="94" r="44" fill="url(#gradD)"/>${icon(ico, 72, 70, 2, C.cream, 1.7)}`;
  const tagW = tw(tag, 14) + 28;
  const items = lines.map((l, i) => {
    const y = 196 + i * 31;
    const parts = l.split('**').map((s, j) => (j % 2 ? `<tspan fill="${C.yellow}" font-weight="700">${esc(s)}</tspan>` : esc(s))).join('');
    return `<use href="#paw" fill="${C.orange}" transform="translate(44 ${y - 6}) scale(.55)"/><text x="62" y="${y}" font-family="${SANS}" font-size="17" fill="${C.cream}">${parts}</text>`;
  }).join('\n');
  const body = `
<ellipse class="s" cx="${W / 2}" cy="${H - 8}" rx="250" ry="5" fill="#000" style="animation-delay:${delay}s"/>
<g class="f" style="animation-delay:${delay}s">
<rect x="10" y="10" width="${W - 20}" height="${H - 34}" rx="26" fill="url(#card)"/>
<rect class="g" x="10" y="10" width="${W - 20}" height="${H - 34}" rx="26" fill="none" stroke="${C.orange}" stroke-width="1.5" style="animation-delay:${delay}s"/>
${visual}
<text x="176" y="86" font-family="${SANS}" font-size="32" font-weight="800" fill="url(#grad)">${esc(title)}</text>
<rect x="176" y="102" width="${tagW}" height="28" rx="14" fill="rgba(255,159,28,.15)" stroke="${C.orange}" stroke-opacity=".45"/>
<text x="${176 + 14}" y="121" font-family="${SANS}" font-size="14" font-weight="700" fill="${C.orange}">${esc(tag)}</text>
${items}
</g>`;
  files[`card-${id}.svg`] = svg(W, H, body);
}

tarjeta('minecraft', {
  cat: 'minecraft', title: 'Minecraft', tag: 'Java + Bedrock', delay: 0,
  lines: [
    'Vanilla, Paper, Purpur, Fabric, Forge, NeoForge, Quilt',
    '**Modpacks** de Modrinth y CurseForge en un clic',
    'Plugins y mods con dependencias y huella verificada',
    'Dominio sin puerto + **enrutador por dominio**',
    '**Geyser** + Floodgate y **TCPShield** opcional',
  ],
});
tarjeta('terraria', {
  cat: 'terraria', title: 'Terraria', tag: 'Vanilla y TShock', delay: 0.8,
  lines: [
    'Servidores **Vanilla** y **TShock**',
    'Subir y bajar mundos, contraseña y dominio',
    'Plugins desde un .dll, un .zip o un repo de GitHub',
    '**Backups** y **tareas programadas**',
    'Auto-reinicio si el servidor se cae',
  ],
});
tarjeta('teamspeak', {
  cat: 'headset', title: 'TeamSpeak 3', tag: 'Voz para tu grupo', delay: 1.6,
  lines: [
    'Crear servidores de voz en un clic',
    'Canales y usuarios **en vivo**',
    'Expulsar, banear y crear canales',
    'Llave de admin a la vista',
    '**Backups** programados con restauración',
  ],
});
tarjeta('bots', {
  cat: 'bot', title: 'Bots 24/7', tag: 'Node.js y Python', delay: 2.4,
  lines: [
    'Desde **Git** (o una carpeta del repo), subida o plantilla',
    'Sube un **.env** completo de una vez',
    'Auto-deploy con **webhook de GitHub**',
    'Auto-reinicio con protección contra bucles',
    '**Backups** y **tareas programadas** por bot',
  ],
});
tarjeta('web', {
  ico: 'globe', title: 'Web Hosting', tag: 'Estático y PHP', delay: 3.2,
  lines: [
    'Sitios estáticos y **PHP** (PHP-FPM por sitio)',
    '**HTTPS con Let\'s Encrypt** en un botón',
    'Renovación automática del certificado',
    'Subdominios automáticos',
    'Administrador de archivos en el navegador',
  ],
});
tarjeta('bases', {
  ico: 'db', title: 'Bases de datos', tag: 'PostgreSQL · MariaDB · MySQL', delay: 4,
  lines: [
    'Procesos **nativos**, sin contenedores',
    '**Adminer** integrado, sin escribir la clave',
    'Backups programados',
    'Contraseñas **cifradas** en el panel',
    'Usuarios y bases desde la interfaz',
  ],
});

// ── Chips "Y además" ────────────────────────────────────────────────────────────
{
  const items = [
    ['Monitoreo', 'CPU, RAM, red, discos y', 'temperatura con 30 días'],
    ['Alertas', 'A Discord cuando algo se cae', 'o el equipo se calienta'],
    ['Backups en otro disco', 'Copia automática de todos', 'los backups (BACKUP_MIRROR_DIR)'],
    ['Energía', 'Wake-on-LAN y apagado', 'del equipo desde el panel'],
    ['Seguridad', '2FA, auditoría, rate limit,', 'Helmet + CSP y panel sin root'],
    ['Usuarios amigo', 'Solo sus servidores, con', 'un nivel por servidor'],
    ['Comando quesito', 'Estado, logs, reiniciar,', 'actualizar y respaldo de la base'],
    ['API con Swagger', 'Documentada en /api/docs', '(con API_DOCS=1)'],
    ['Landing pública', 'Inicio con los servidores', 'públicos; el panel en /panel'],
  ];
  const icons = ['gear', 'heart', 'db', 'plug', 'shield', 'globe', 'term', 'code', 'map'];
  const W = 1200, cw = 380, ch = 128, gap = 30;
  const H = 3 * ch + 2 * 12 + 30;
  let body = '';
  items.forEach(([t, a, b], i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = col * (cw + 30 / 1) + (W - (3 * cw + 2 * 30)) / 2;
    const y = row * (ch + 12) + 10;
    const d = ((i * 0.45) % 4).toFixed(2);
    body += `
<g class="f" style="animation-delay:${d}s">
<rect x="${x}" y="${y}" width="${cw}" height="${ch - 14}" rx="20" fill="url(#card)"/>
<rect class="g" x="${x}" y="${y}" width="${cw}" height="${ch - 14}" rx="20" fill="none" stroke="${C.orange}" stroke-width="1.3" style="animation-delay:${d}s"/>
<circle cx="${x + 42}" cy="${y + 57}" r="24" fill="url(#gradD)"/>
${icon(icons[i], x + 30, y + 45, 1, C.cream, 2)}
<text x="${x + 82}" y="${y + 40}" font-family="${SANS}" font-size="19" font-weight="800" fill="${C.yellow}">${esc(t)}</text>
<text x="${x + 82}" y="${y + 66}" font-family="${SANS}" font-size="15" fill="${C.cream}">${esc(a)}</text>
<text x="${x + 82}" y="${y + 88}" font-family="${SANS}" font-size="15" fill="${C.muted}">${esc(b)}</text>
</g>`;
  });
  void gap;
  files['ademas.svg'] = svg(W, H, body);
}

// ── Tres puntos de "Cómo funciona" ──────────────────────────────────────────────
{
  const items = [
    ['globe', 'El panel', ['Entra por Cloudflare Tunnel', '(nube naranja, HTTPS).']],
    ['map', 'Los juegos', ['Directo a tu IP con A + SRV.', 'DDNS si cambia la IP; o relay/TCPShield.']],
    ['shield', 'Sin root', ['El backend corre como quesito;', 'lo privilegiado va por quesito-helper.']],
  ];
  const W = 1200, cw = 380, H = 170;
  let body = '';
  items.forEach(([ic, t, ls], i) => {
    const x = i * (cw + 30) + 0;
    const d = (i * 0.7).toFixed(1);
    body += `
<ellipse class="s" cx="${x + cw / 2}" cy="${H - 8}" rx="${cw / 2 - 30}" ry="4" fill="#000" style="animation-delay:${d}s"/>
<g class="f" style="animation-delay:${d}s">
<rect x="${x + 2}" y="10" width="${cw - 4}" height="134" rx="22" fill="url(#card)"/>
<rect class="g" x="${x + 2}" y="10" width="${cw - 4}" height="134" rx="22" fill="none" stroke="${C.orange}" stroke-width="1.3" style="animation-delay:${d}s"/>
<circle cx="${x + 46}" cy="52" r="22" fill="url(#gradD)"/>${icon(ic, x + 34, 40, 1, C.cream)}
<text x="${x + 82}" y="60" font-family="${SANS}" font-size="22" font-weight="800" fill="${C.yellow}">${esc(t)}</text>
${ls.map((l, j) => `<text x="${x + 26}" y="${100 + j * 24}" font-family="${SANS}" font-size="15.5" fill="${j ? C.muted : C.cream}">${esc(l)}</text>`).join('')}
</g>`;
  });
  files['funciona.svg'] = svg(W, H, body);
}

// ── Pasos de instalación ────────────────────────────────────────────────────────
{
  const steps = [
    ['1', 'Descarga', 'install.sh desde main'],
    ['2', 'Instala', 'con tu dominio y tu admin'],
    ['3', 'Configura', 'router y Cloudflare'],
  ];
  const W = 1200, H = 150, cw = 360;
  let body = '';
  steps.forEach(([n, t, s], i) => {
    const x = 20 + i * (cw + 40);
    const d = (i * 0.6).toFixed(1);
    if (i < 2) {
      body += `<g style="animation:huella 2.4s ease-in-out ${(i * 0.6 + 0.3).toFixed(1)}s infinite;opacity:0">
<use href="#paw" fill="${C.orange}" transform="translate(${x + cw + 12} 64) rotate(90) scale(.6)"/>
<use href="#paw" fill="${C.yellow}" transform="translate(${x + cw + 28} 76) rotate(90) scale(.6)"/></g>`;
    }
    body += `
<ellipse class="s" cx="${x + cw / 2}" cy="${H - 10}" rx="${cw / 2 - 30}" ry="4" fill="#000" style="animation-delay:${d}s"/>
<g class="f" style="animation-delay:${d}s">
<rect x="${x}" y="14" width="${cw}" height="104" rx="52" fill="url(#card)"/>
<rect class="g" x="${x}" y="14" width="${cw}" height="104" rx="52" fill="none" stroke="${C.orange}" stroke-width="1.5" style="animation-delay:${d}s"/>
<circle cx="${x + 52}" cy="66" r="36" fill="url(#gradD)"/>
<text x="${x + 52}" y="78" text-anchor="middle" font-family="${SANS}" font-size="34" font-weight="900" fill="${C.cream}">${n}</text>
<text x="${x + 104}" y="60" font-family="${SANS}" font-size="23" font-weight="800" fill="${C.yellow}">${esc(t)}</text>
<text x="${x + 104}" y="88" font-family="${SANS}" font-size="15" fill="${C.muted}">${esc(s)}</text>
</g>`;
  });
  files['pasos.svg'] = svg(W, H, body);
}

// ── Terminal con el comando quesito ─────────────────────────────────────────────
{
  const cmds = [
    ['estado', 'Si el panel responde, memoria, disco y versión'],
    ['logs [n]', 'Últimas líneas del log ("seguir" para verlo en vivo)'],
    ['reiniciar', 'Reinicia guardando antes los servidores de juego'],
    ['actualizar', 'Lo mismo que actualizar.sh'],
    ['admin <usuario>', 'Crea un admin o le pone una contraseña nueva'],
    ['respaldo-db', 'Copia de la base en /var/backups/quesito'],
    ['red', 'Diagnóstico de red (IP pública, puertos, DNS)'],
  ];
  const W = 1200, H = 96 + cmds.length * 44 + 50;
  const total = 16;
  const lines = cmds.map(([c, d], i) => {
    const y = 104 + i * 44;
    return `<g style="animation:aparece ${total}s ease ${(i * 0.7).toFixed(1)}s infinite both">
<text x="44" y="${y}" font-family="${MONO}" font-size="18"><tspan fill="${C.orange}">$</tspan><tspan fill="${C.muted}"> sudo </tspan><tspan fill="${C.yellow}" font-weight="700">quesito</tspan><tspan fill="${C.cream}"> ${esc(c)}</tspan></text>
<text x="520" y="${y}" font-family="${SANS}" font-size="16.5" fill="${C.muted}"># ${esc(d)}</text></g>`;
  }).join('\n');
  const cy = 104 + cmds.length * 44;
  const body = `
<ellipse class="s" cx="600" cy="${H - 8}" rx="520" ry="5" fill="#000"/>
<g class="f">
<rect x="10" y="10" width="${W - 20}" height="${H - 34}" rx="20" fill="#0c0906"/>
<rect class="g" x="10" y="10" width="${W - 20}" height="${H - 34}" rx="20" fill="none" stroke="${C.orange}" stroke-width="1.5"/>
<path d="M10 54V30a20 20 0 0 1 20-20h1140a20 20 0 0 1 20 20v24z" fill="${C.bg1}"/>
<circle cx="40" cy="32" r="7" fill="#ff5f56"/><circle cx="62" cy="32" r="7" fill="#ffbd2e"/><circle cx="84" cy="32" r="7" fill="#27c93f"/>
<text x="600" y="38" text-anchor="middle" font-family="${MONO}" font-size="15" fill="${C.muted}">quesito@servidor: ~</text>
${lines}
<text x="44" y="${cy}" font-family="${MONO}" font-size="18" fill="${C.orange}">$ <tspan fill="${C.cream}" style="animation:parpadeo 1s steps(1) infinite">▌</tspan></text>
</g>`;
  files['terminal.svg'] = svg(W, H, body);
}

// ── Permisos ────────────────────────────────────────────────────────────────────
{
  const W = 1200, H = 330;
  const roles = [
    ['admin', 'Todo: servidores, usuarios,', 'ajustes y energía', 0],
    ['amigo', 'Solo los servidores que', 'un admin le asigne', 0.8],
  ];
  let body = '';
  roles.forEach(([t, a, b, d], i) => {
    const x = 30 + i * 580;
    body += `
<g class="f" style="animation-delay:${d}s">
<rect x="${x}" y="12" width="560" height="110" rx="24" fill="url(#card)"/>
<rect class="g" x="${x}" y="12" width="560" height="110" rx="24" fill="none" stroke="${C.orange}" stroke-width="1.4" style="animation-delay:${d}s"/>
<circle cx="${x + 58}" cy="67" r="32" fill="url(#gradD)"/>${icon(i ? 'heart' : 'shield', x + 40, 49, 1.5, C.cream, 1.8)}
<text x="${x + 110}" y="58" font-family="${SANS}" font-size="26" font-weight="800" fill="${C.yellow}">${t}</text>
<text x="${x + 110 + tw(t, 26) + 14}" y="58" font-family="${MONO}" font-size="15" fill="${C.muted}">${i ? 'viewer' : 'admin'}</text>
<text x="${x + 110}" y="88" font-family="${SANS}" font-size="16" fill="${C.cream}">${esc(a)} ${esc(b)}</text>
</g>`;
  });
  const lv = [['Ver', 'mirar estado y consola'], ['Operar', 'encender, apagar, comandos'], ['Gestionar', 'backups, tareas, ajustes'], ['Archivos', 'subir y editar, plugins']];
  const lw = 250, gap = 30;
  const x0 = (W - (4 * lw + 3 * gap)) / 2;
  body += `<text x="600" y="168" text-anchor="middle" font-family="${SANS}" font-size="16" fill="${C.muted}">Niveles de un amigo, de menos a más · quitar un permiso aplica al instante</text>`;
  lv.forEach(([t, s], i) => {
    const x = x0 + i * (lw + gap);
    const d = (i * 0.5).toFixed(1);
    if (i < 3) body += `<path d="M${x + lw + 6} 246l${gap - 14} 0m-7 -7l7 7-7 7" fill="none" stroke="${C.orange}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    body += `
<g class="f" style="animation-delay:${d}s">
<rect x="${x}" y="196" width="${lw}" height="100" rx="50" fill="url(#card)"/>
<rect x="${x}" y="196" width="${lw}" height="100" rx="50" fill="none" stroke="${C.orange}" stroke-width="1.5" style="animation:brillo 4s ease-in-out ${(i * 0.6).toFixed(1)}s infinite"/>
<text x="${x + lw / 2}" y="240" text-anchor="middle" font-family="${SANS}" font-size="22" font-weight="800" fill="${C.yellow}">${i + 1}. ${t}</text>
<text x="${x + lw / 2}" y="266" text-anchor="middle" font-family="${SANS}" font-size="14.5" fill="${C.muted}">${esc(s)}</text>
</g>`;
  });
  files['permisos.svg'] = svg(W, H, body);
}

// ── Estados de Quesi-Cat ────────────────────────────────────────────────────────
{
  const cats = [['idle-1', 'Tranquilo', 'en reposo'], ['happy', 'Contento', 'al pasarle el mouse'], ['alert', '¡Alerta!', 'algo se cayó'], ['sleep', 'Durmiendo', 'todo en calma'], ['minecraft', 'Minando', 'en Minecraft']];
  const W = 1200, H = 290, cw = 216, gap = 30;
  const x0 = (W - (5 * cw + 4 * gap)) / 2;
  let body = '';
  cats.forEach(([n, t, s], i) => {
    const x = x0 + i * (cw + gap);
    const d = (i * 0.55).toFixed(2);
    body += `
<ellipse class="s" cx="${x + cw / 2}" cy="${H - 10}" rx="${cw / 2 - 26}" ry="4" fill="#000" style="animation-delay:${d}s"/>
<g class="f" style="animation-delay:${d}s">
<rect x="${x}" y="10" width="${cw}" height="250" rx="30" fill="url(#card)"/>
<rect class="g" x="${x}" y="10" width="${cw}" height="250" rx="30" fill="none" stroke="${C.orange}" stroke-width="1.4" style="animation-delay:${d}s"/>
<circle cx="${x + cw / 2}" cy="${100}" r="78" fill="url(#halo)"/>
<image href="${catUri(n)}" x="${x + cw / 2 - 75}" y="24" width="150" height="150"/>
<text x="${x + cw / 2}" y="208" text-anchor="middle" font-family="${SANS}" font-size="21" font-weight="800" fill="${C.yellow}">${esc(t)}</text>
<text x="${x + cw / 2}" y="234" text-anchor="middle" font-family="${SANS}" font-size="14.5" fill="${C.muted}">${esc(s)}</text>
</g>`;
  });
  files['gatos.svg'] = svg(W, H, body);
}

// ── Tecnologías ─────────────────────────────────────────────────────────────────
{
  const rows = [
    ['TypeScript', 'Fastify 5', 'WebSocket', 'PostgreSQL', 'Node.js 22', 'Swagger'],
    ['React 19', 'Vite', 'Zustand', 'Framer Motion', 'Nginx', 'PM2'],
    ['Debian 12', 'Cloudflare', "Let's Encrypt", 'PHP-FPM', 'GitHub Actions'],
  ];
  const W = 1200, rh = 62;
  const H = rows.length * rh + 20;
  let body = '';
  let k = 0;
  rows.forEach((r, ri) => {
    const ws = r.map((t) => tw(t, 17) + 60);
    const total = ws.reduce((a, b) => a + b, 0) + (r.length - 1) * 16;
    let x = (W - total) / 2;
    r.forEach((t, i) => {
      const y = 12 + ri * rh;
      const d = ((k++ * 0.37) % 4).toFixed(2);
      body += `
<g class="f" style="animation-delay:${d}s">
<rect x="${x}" y="${y}" width="${ws[i]}" height="44" rx="22" fill="${ri === 1 ? 'url(#gradD)' : C.bg1}"/>
<rect class="g" x="${x}" y="${y}" width="${ws[i]}" height="44" rx="22" fill="none" stroke="${C.yellow}" stroke-width="1.3" style="animation-delay:${d}s"/>
<use href="#paw" fill="${ri === 1 ? C.cream : C.orange}" transform="translate(${x + 24} ${y + 23}) scale(.62)"/>
<text x="${x + 42}" y="${y + 28}" font-family="${SANS}" font-size="17" font-weight="700" fill="${C.cream}">${esc(t)}</text>
</g>`;
      x += ws[i] + 16;
    });
  });
  files['stack.svg'] = svg(W, H, body);
}

// ── Pie ─────────────────────────────────────────────────────────────────────────
{
  const W = 1200, H = 260;
  const zs = [0, 1, 2].map((i) => `<text x="${676 + i * 12}" y="${86 - i * 8}" font-family="${SANS}" font-size="${20 + i * 4}" font-weight="800" fill="${C.yellow}" style="animation:zz 3s ease-out ${i}s infinite;opacity:0">z</text>`).join('');
  const body = `
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="28" fill="url(#card)"/>
<rect class="g" x="1" y="1" width="${W - 2}" height="${H - 2}" rx="28" fill="none" stroke="${C.orange}" stroke-width="1.4"/>
<circle cx="600" cy="110" r="100" fill="url(#halo)"/>
<g class="f"><image href="${catUri('sleep')}" x="525" y="30" width="150" height="150"/></g>
${zs}
<text x="600" y="210" text-anchor="middle" font-family="${SANS}" font-size="19" fill="${C.cream}">Hecho con <tspan fill="${C.orange}">♥</tspan> en Chile · Quesi-Cat duerme tranquilo mientras tus servidores corren</text>
<text x="600" y="238" text-anchor="middle" font-family="${SANS}" font-size="14" fill="${C.muted}">MIT © Quesito Hosting</text>`;
  files['pie.svg'] = svg(W, H, body);
}

for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
console.log(`${Object.keys(files).length} SVG generados en ${OUT}`);
