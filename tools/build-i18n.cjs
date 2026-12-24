#!/usr/bin/env node
'use strict';

/* Language versions of the site. The English pages in the root are the source of the structure and of the keys:
   i18n/<dir>.json maps each English text to its translation. Run after editing either:

       node tools/build-i18n.cjs           writes /<dir>/*.html, sitemap.xml and the i18n: regions of the English pages
       node tools/build-i18n.cjs --keys    prints every text that needs a translation, one JSON string per line

   In a key, inline tags are numbered: "Write to <1>our form</1>". A translation keeps the same numbers.
   An image is swapped for its translated copy when <folder>/<dir>/<file> exists. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const SITE = 'https://ksivok-games.org/';

// dir: folder of the pages ('' = the English root), lang: html lang and hreflang.
const LANGS = [
    { dir: '', lang: 'en', name: 'English' },
    { dir: 'ru', lang: 'ru', name: 'Русский' },
    { dir: 'de', lang: 'de', name: 'Deutsch' },
    { dir: 'fr', lang: 'fr', name: 'Français' },
    { dir: 'es', lang: 'es', name: 'Español' },
    { dir: 'it', lang: 'it', name: 'Italiano' },
    { dir: 'pt-br', lang: 'pt-BR', name: 'Português (Brasil)' },
    { dir: 'pl', lang: 'pl', name: 'Polski' },
    { dir: 'tr', lang: 'tr', name: 'Türkçe' },
    { dir: 'uk', lang: 'uk', name: 'Українська' },
    { dir: 'be', lang: 'be', name: 'Беларуская' },
    { dir: 'zh-cn', lang: 'zh-Hans', name: '简体中文' },
    { dir: 'zh-tw', lang: 'zh-Hant', name: '繁體中文' },
    { dir: 'ja', lang: 'ja', name: '日本語' },
    { dir: 'ko', lang: 'ko', name: '한국어' }
];
const PAGES = ['index.html', 'gardenkin.html', 'deckload.html', 'contact.html'];
const LATIN_TEXT_FONT = ['en', 'de', 'fr', 'es', 'it', 'pt-BR']; // what fonts/nunito-latin.woff2 can draw

// Names: the same in every language unless its file says otherwise.
const KEEP = new Set(['Ksivok Games', 'Gardenkin', 'Deckload', 'Chicken Yeet', 'Monster Chain', 'Match All Pairs',
    'Match All Pairs: Memory Game', 'Find A Letter', 'Magnet Sort', 'Museum Night Shift', 'Oddwish Well',
    'Dungeon Shop Rush', 'FIGHT FOR BRAINROT', '+1 Jump Power: Be GOAT', 'Miner Wars: Ore Clash', 'KSIVOK GAMES',
    'Andrey Panteleev', 'Yehor Kompantsev', 'Google Play', 'Playgama', 'GameMonetize', 'Roblox', 'Windows', 'macOS',
    'Linux', 'Android <1>4</1>', 'Roblox <1>3</1>', 'YouTube', 'X', 'Bluesky', 'Instagram', 'Facebook', 'LinkedIn',
    'inbox@ksivok-games.org', 'inbox<1><2>@ksivok-games.org</2>']);

const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const FILLED = /(<!-- i18n:(\w+) -->)[\s\S]*?(<!-- \/i18n:\2 -->)/g; // a generated region: not a text
const urlOf = (dir, page) => SITE + (dir && dir + '/') + (page === 'index.html' ? '' : page);

/* ---- Texts ---- */
const VOID = /^<(?:meta|link|img|input|br|wbr|source|!)/i;

function parse(html) {
    const top = { open: '', close: '', kids: [] };
    const stack = [top];
    for (const [token] of html.matchAll(/<!--[\s\S]*?-->|<(script|svg)\b[\s\S]*?<\/\1>|<[^<>]*>|[^<]+/g)) {
        const parent = stack[stack.length - 1];
        if (token.startsWith('</')) { parent.close = token; stack.pop(); }
        else if (token[0] !== '<') parent.kids.push(token);
        else {
            const node = { open: token, close: '', kids: [] };
            parent.kids.push(node);
            if (!VOID.test(token) && !/^<(?:script|svg)/.test(token)) stack.push(node);
        }
    }
    if (stack.length !== 1) throw new Error('unbalanced HTML near ' + stack[stack.length - 1].open);
    return top;
}

const isText = node => typeof node === 'string' && /\S/.test(node);
const isBreak = node => /^<(?:svg|script|!--)/.test(node.open || '');

function translateRun(nodes, t) {
    const tags = [];
    const flat = list => list.map(node => {
        if (typeof node === 'string') return node;
        const n = tags.push(node);
        return `<${n}>` + (node.close ? flat(node.kids) + `</${n}>` : '');
    }).join('');
    const raw = flat(nodes);
    const key = raw.trim().replace(/\s+/g, ' ');
    const text = /\p{L}/u.test(key.replace(/<[^>]*>/g, '')) ? t(key) : key;
    if ((text.match(/<\/?\d+>/g) || []).sort().join() !== (key.match(/<\/?\d+>/g) || []).sort().join()) {
        throw new Error('numbered tags differ: ' + key + ' -> ' + text);
    }
    return raw.match(/^\s*/)[0] + text.replace(/<(\/?)(\d+)>/g, (_, end, n) => end ? tags[n - 1].close : tagOf(tags[n - 1], t))
        + raw.match(/\s*$/)[0];
}

// A text is the whole content of an element that holds words of its own; an icon splits it.
function render(nodes, t) {
    if (!nodes.some(isText)) {
        return nodes.map(node => typeof node === 'string' ? node : tagOf(node, t) + render(node.kids, t) + node.close).join('');
    }
    let out = '', run = [];
    for (const node of nodes.concat(null)) {
        if (node && !isBreak(node)) { run.push(node); continue; }
        if (run.length) out += translateRun(run, t);
        run = [];
        if (node) out += tagOf(node, t);
    }
    return out;
}

function tagOf(node, t) {
    const attr = (tag, pattern) => tag.replace(pattern, (_, before, value) => before + '"' + t(value).replace(/"/g, '&quot;') + '"');
    if (node.open.startsWith('<meta')) {
        return /"(?:description|og:title|og:description|og:image:alt)"/.test(node.open) ? attr(node.open, /(\bcontent=)"([^"]+)"/) : node.open;
    }
    if (isBreak(node)) return node.open;
    return attr(node.open, /(\s(?:alt|aria-label|data-msg-[a-z]+)=)"([^"]+)"/g);
}

/* ---- Links, images, structured data ---- */
function localize(html, dir, t) {
    // The translated copy of an image or the path itself.
    const image = file => {
        const copy = file.replace(/[^/]+$/, dir + '/$&');
        return /\.(?:webp|jpg|png)$/.test(file) && fs.existsSync(path.join(root, copy)) ? copy : file;
    };
    html = html.replace(/(\s(?:href|src|poster)=)"([^"]*)"/g, (all, attr, value) => {
        if (/^(?:[a-z]+:|#)/i.test(value)) return all;
        if (/^\/(?:#|$)/.test(value)) return `${attr}"/${dir}${value}"`;
        if (value[0] === '/' || PAGES.includes(value.split(/[?#]/)[0])) return all;
        return `${attr}"../${image(value)}"`;
    });
    html = html.replace(/(<(?:link rel="canonical" href|meta property="og:url" content)=")([^"]*)"/g,
        (_, tag, url) => tag + pageUrl(url, dir) + '"');
    return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(\n\s*<\/script>)/g, (_, open, json, close) => {
        const data = JSON.parse(json, function (key, value) {
            if (typeof value !== 'string') return value;
            if ((key === 'description' || key === 'name')) return t(value);
            if (key === 'item' || (key === 'url' && this['@type'] === 'VideoGame')) return pageUrl(value, dir);
            return value.startsWith(SITE) ? SITE + image(value.slice(SITE.length)) : value;
        });
        return open + '\n' + JSON.stringify(data, null, 2).replace(/^/gm, '    ') + close;
    });
}

function pageUrl(url, dir) {
    const page = url.startsWith(SITE) ? url.slice(SITE.length) || 'index.html' : '';
    return PAGES.includes(page) ? urlOf(dir, page) : url;
}

/* ---- Generated regions ---- */
const alternates = page => LANGS.map(({ dir, lang }) => [lang, urlOf(dir, page)]).concat([['x-default', urlOf('', page)]]);

function regions(html, page, dir, t) {
    const inPages = PAGES.includes(page); // 404.html has no versions: its switcher leads to the home pages
    const put = (name, lines) => {
        const pattern = new RegExp(`^([ ]*)<!-- i18n:${name} -->[\\s\\S]*?<!-- /i18n:${name} -->`, 'm');
        if (!pattern.test(html)) throw new Error(page + ' has no i18n:' + name + ' region');
        html = html.replace(pattern, (_, pad) => [`<!-- i18n:${name} -->`, ...lines, `<!-- /i18n:${name} -->`].map(line => pad + line).join('\n'));
    };
    if (inPages) put('alternates', alternates(page).map(([lang, url]) => `<link rel="alternate" hreflang="${lang}" href="${url}">`));
    const current = LANGS.find(entry => entry.dir === dir);
    put('switcher', [
        '<details class="lang-menu" id="lang-menu">',
        `    <summary aria-label="${t('Language')}: ${current.name}"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2c-6 6-6 14 0 20M12 2c6 6 6 14 0 20"/></svg><span>${current.lang.slice(0, 2)}</span></summary>`,
        '    <ul>',
        ...LANGS.map(({ dir: to, lang, name }) => `        <li><a href="${urlOf(to, inPages ? page : 'index.html').slice(SITE.length - 1)}" hreflang="${lang}" lang="${lang}"${to === dir ? ' aria-current="true"' : ''}>${name}</a></li>`),
        '    </ul>',
        '</details>'
    ]);
    return html;
}

function sitemap() {
    const lines = Array.from(read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)).flatMap(([, loc, lastmod]) => {
        const page = loc.slice(SITE.length) || 'index.html';
        if (page.includes('/')) return []; // a language version: written with its English page
        const entry = (url, links) => `  <url><loc>${url}</loc><lastmod>${lastmod}</lastmod>${links}</url>`;
        if (!PAGES.includes(page)) return [entry(loc, '')];
        const links = alternates(page).map(([lang, url]) => `\n    <xhtml:link rel="alternate" hreflang="${lang}" href="${url}"/>`).join('') + '\n  ';
        return LANGS.map(({ dir }) => entry(urlOf(dir, page), links));
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
        + lines.join('\n') + '\n</urlset>\n';
}

/* ---- Build ---- */
// Returns { files: Map(path -> content), keys: every text that needs a translation, problems }.
function build() {
    const files = new Map(), keys = new Set(), problems = [];
    for (const page of PAGES.concat('404.html')) files.set(page, regions(read(page), page, '', key => key));
    for (const { dir, lang } of LANGS.slice(1)) {
        const file = `i18n/${dir}.json`;
        const texts = fs.existsSync(path.join(root, file)) ? JSON.parse(read(file)) : {};
        const used = new Set();
        const t = key => {
            used.add(key);
            if (!KEEP.has(key)) keys.add(key);
            if (texts[key]) return texts[key];
            if (!KEEP.has(key)) problems.push(`${file}: no translation of ${JSON.stringify(key)}`);
            return key;
        };
        for (const page of PAGES) {
            let html = render(parse(read(page).replace(FILLED, '$1$3')).kids, t);
            html = localize(html, dir, t).replace('<html lang="en">', `<html lang="${lang}">`);
            if (!LATIN_TEXT_FONT.includes(lang)) html = html.replace(/\n.*rel="preload" href="[^"]*nunito-latin.*/, '');
            files.set(dir + '/' + page, regions(html, page, dir, t)
                .replace('<!DOCTYPE html>', `<!DOCTYPE html>\n<!-- Generated by tools/build-i18n.cjs from ${page} and ${file}. Do not edit. -->`));
        }
        for (const key of Object.keys(texts)) if (!used.has(key)) problems.push(`${file}: unused text ${JSON.stringify(key)}`);
    }
    files.set('sitemap.xml', sitemap());
    return { files, keys: [...keys], problems: [...new Set(problems)] };
}

module.exports = { LANGS, PAGES, build, read, urlOf, alternates };

if (require.main === module) {
    const { files, keys, problems } = build();
    if (process.argv.includes('--keys')) {
        console.log(keys.map(key => JSON.stringify(key)).join('\n'));
    } else if (problems.length) {
        console.error(problems.join('\n') + '\nNothing written.');
        process.exitCode = 1;
    } else {
        // The checkout decides the line endings (git autocrlf).
        const eol = fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('\r\n') ? '\r\n' : '\n';
        for (const [file, text] of files) {
            fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
            fs.writeFileSync(path.join(root, file), text.replace(/\n/g, eol));
        }
        console.log(`${files.size} files written.`);
    }
}
