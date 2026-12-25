// Rewrites the project list in README.md from the owner's public repositories.
// Forks, archived repositories and this one are left out.
import { readFile, writeFile } from 'node:fs/promises';

const owner = process.env.GITHUB_REPOSITORY_OWNER || 'TheTahsinShahriar';
const token = process.env.GITHUB_TOKEN;

async function api(path, raw = false) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: {
      accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'user-agent': 'profile-readme',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return raw ? res.text() : res.json();
}

// Used where a project's own line is a slogan that doesn't say what it is.
const summaries = { trixia: 'Free, open-source board games and puzzles.' };

const escape = (s) => s.replace(/&(?!\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const path = (s) => s.split('/').map((p) => encodeURIComponent(decodeURIComponent(p))).join('/');

// The icon and the one-line summary come from the top of each project's own README.
// Without them, it looks for an icon file and uses the repository's description.
async function describe(repo) {
  const top = ((await api(`repos/${owner}/${repo.name}/readme`, true)) || '').slice(0, 2500);
  const images = [...top.matchAll(/<img[^>]*\bsrc="([^"]+)"|!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1] || m[2]);
  const own = images.find((src) => !/^https?:/.test(src));
  let icon = own && (/(icon|logo)/i.test(own) || own.toLowerCase().includes(repo.name.toLowerCase())) ? own : null;
  if (!icon) {
    const tree = await api(`repos/${owner}/${repo.name}/git/trees/${repo.default_branch}?recursive=1`);
    icon = tree?.tree.map((f) => f.path).filter((f) => /(^|\/)(icon|logo)[^/]*\.(svg|png)$/i.test(f)).sort((a, b) => a.length - b.length)[0];
  }
  const summary = summaries[repo.name] || top.match(/^\*([^*\n]+)\*$/m)?.[1] || repo.description || '';
  const manifest = await api(`repos/${owner}/${repo.name}/contents/manifest.json`, true);
  return {
    ...repo,
    icon: icon ? `https://raw.githubusercontent.com/${owner}/${repo.name}/${repo.default_branch}/${path(icon.replace(/^\.?\//, ''))}` : 'assets/project.svg',
    summary: summary.trim().replace(/([^.!?])$/, '$1.'),
    extension: !!manifest?.includes('manifest_version') || repo.topics.some((t) => /^(chrome|browser)-extension$/.test(t)),
  };
}

function table(repos) {
  const rows = repos.map((r) => {
    const icon = `<img src="${escape(r.icon)}" width="40" height="40" alt="">`;
    const site = /^https:\/\//.test(r.homepage || '') ? ` &nbsp;<a href="${escape(r.homepage)}">Website</a>` : '';
    return `<tr>
<td width="64" align="center">${icon}</td>
<td width="760"><a href="${r.html_url}"><b>${escape(r.name.replace(/_/g, ' '))}</b></a>${site}<br>${escape(r.summary)}</td>
</tr>`;
  });
  return `<table>\n${rows.join('\n')}\n</table>`;
}

const all = [];
for (let page = 1; ; page++) {
  const batch = await api(`users/${owner}/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
  all.push(...batch);
  if (batch.length < 100) break;
}
const repos = await Promise.all(
  all.filter((r) => !r.private && !r.fork && !r.archived && r.name.toLowerCase() !== owner.toLowerCase()).map(describe),
);
if (!repos.length) throw new Error('No projects found, so the README was left alone.');

repos.sort((a, b) => b.stargazers_count - a.stargazers_count || a.name.localeCompare(b.name));
const groups = [
  ['Browser extensions', repos.filter((r) => r.extension)],
  ['Other projects', repos.filter((r) => !r.extension)],
];
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date());
const list = groups.filter(([, g]) => g.length).map(([name, g]) => `## ${name}\n\n${table(g)}`).join('\n\n');

const readme = await readFile('README.md', 'utf8');
const block = /(<!-- projects:start[^>]*-->)[\s\S]*(<!-- projects:end -->)/;
if (!block.test(readme)) throw new Error('The project markers are missing from README.md.');
// The date changes every week, so there is always a commit. GitHub turns off scheduled workflows after 60 days without one.
await writeFile('README.md', readme.replace(block, (_, a, b) => `${a}\n\n${list}\n\n<sub>Updated ${date}</sub>\n\n${b}`));
console.log(repos.map((r) => `${r.extension ? 'extension' : 'project  '} ${r.name}: ${r.summary}`).join('\n'));
