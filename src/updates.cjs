// Read-only release discovery. Downloads open in the browser; nothing is installed here.
const https = require('node:https');
const { version } = require('../package.json');
const repositoryPath = 'RenWuJun/image-vibe-seeker';
const repository = `https://github.com/${repositoryPath}`;
const links = Object.freeze({ repository, documentation: `${repository}/wiki`, releases: `${repository}/releases`, issues: `${repository}/issues`, license: 'https://www.apache.org/licenses/LICENSE-2.0' });
function versionParts(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/.exec(value || '');
  return match ? match.slice(1).map(Number) : null;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}
function trustedDownload(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://github.com' && !url.username && !url.password &&
      url.pathname.startsWith(`/${repositoryPath}/releases/download/`);
  } catch { return false; }
}
function compatibleAsset(asset, platform, arch, debian) {
  if (!asset || asset.state !== 'uploaded' || !trustedDownload(asset.browser_download_url)) return false;
  const name = asset.name?.toLowerCase() || '';
  if (!/^image[-_]?vibe[-_]?seeker[-_]/.test(name)) return false;
  const tokens = name.split(/[-_.]/);
  const arches = {arm64: ['arm64','aarch64'], x64: ['x64','x86_64','amd64'], ia32: ['ia32','i386','x86']}[arch] || [];
  const matchesArch = arches.some(value => new RegExp(`(?:^|[-_.])${value}(?:[-_.]|$)`).test(name));
  if (!matchesArch && !(platform === 'darwin' && tokens.includes('universal'))) return false;
  if (platform === 'darwin') return name.endsWith('.dmg');
  if (platform === 'win32') return name.endsWith('.exe');
  if (platform === 'linux') return name.endsWith('.appimage') || (debian && name.endsWith('.deb'));
  return false;
}
function selectRelease(releases, {currentVersion = version, platform = process.platform, arch = process.arch, debian = false} = {}) {
  const current = versionParts(currentVersion);
  const stable = releases.filter(r => !r.draft && !r.prerelease && versionParts(r.tag_name))
    .sort((a,b) => compare(versionParts(b.tag_name), versionParts(a.tag_name)));
  let anyPackage = false, newerWithoutPackage = false;
  for (const release of stable) {
    const asset = (release.assets || []).filter(a => compatibleAsset(a, platform, arch, debian))
      .sort((a,b) => Number(b.name.endsWith('.deb')) - Number(a.name.endsWith('.deb')))[0];
    if (asset) anyPackage = true;
    if (!current || compare(versionParts(release.tag_name), current) <= 0) continue;
    if (asset) return {status:'available', version: release.tag_name.replace(/^v/, ''), download:asset.browser_download_url};
    newerWithoutPackage = true;
  }
  return {status: newerWithoutPackage ? 'unavailable' : anyPackage ? 'current' : 'no-package'};
}
function requestPage(page) {
  return new Promise((resolve,reject) => {
    const request = https.get(`https://api.github.com/repos/${repositoryPath}/releases?per_page=100&page=${page}`, {
      headers: {'User-Agent':`Image-Vibe-Seeker/${version}`, Accept:'application/vnd.github+json', 'X-GitHub-Api-Version':'2022-11-28'},
    }, response => {
      if (response.statusCode !== 200) {
        response.resume(); reject(Object.assign(new Error(undefined, {cause: {httpStatus: response.statusCode}}), {status:response.statusCode})); return;
      }
      const chunks = []; let size = 0;
      response.on('data', chunk => {size += chunk.length; if (size > 8 * 1024 * 1024) request.destroy(new Error(undefined, {cause: {code: 'RESPONSE_TOO_LARGE'}})); else chunks.push(chunk);});
      response.on('error', reject);
      response.on('end', () => {try {resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));} catch(error) {reject(error);}});
    });
    const timeout = setTimeout(() => request.destroy(new Error(undefined, {cause: {code: 'UPDATE_CHECK_TIMEOUT'}})), 15000);
    request.on('error', reject);
    request.on('close', () => clearTimeout(timeout));
  });
}
class UpdateChecker {
  constructor({request = requestPage, notify = () => {}, ...target} = {}) {
    this.request = request; this.notify = notify; this.target = target; this.state = {status:'idle'}; this.pending = null;
  }
  snapshot() {return {...this.state};}
  publish(state) {this.state = state; this.notify(this.snapshot()); return this.snapshot();}
  check() {
    if (this.pending) return this.pending;
    this.publish({status:'checking'});
    this.pending = this.fetch().finally(() => {this.pending = null;});
    return this.pending;
  }
  async fetch() {
    try {
      const releases = [];
      for (let page = 1; page <= 10; page++) {
        const batch = await this.request(page);
        if (!Array.isArray(batch)) throw new TypeError();
        releases.push(...batch);
        if (batch.length < 100) return this.publish({...selectRelease(releases, this.target), checkedAt:Date.now()});
      }
      throw new RangeError(); // An incomplete listing must not claim the app is up to date.
    } catch(error) {
      return this.publish({status:'error', reason:[403,429].includes(error.status) ? 'rate-limit' : 'network', checkedAt:Date.now()});
    }
  }
}
function isDebian() {
  if (process.platform !== 'linux') return false;
  try {return /^(?:ID|ID_LIKE)=["']?(?:[^\n]*\s)?(?:debian|ubuntu)(?:\s|["']|$)/m.test(require('node:fs').readFileSync('/etc/os-release','utf8'));}
  catch {return false;}
}
module.exports = {UpdateChecker, selectRelease, compatibleAsset, trustedDownload, version, links, isDebian};
