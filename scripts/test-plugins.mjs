/**
 * REQ-023 Phase A 插件化框架底座全链路自动化单测：
 * 1. 目录扫描、零插件零开销与 registry.json 持久化 / 损坏兜底
 * 2. plugin.json schema 严格校验、未来扩展 kind 兼容跳过与权限白名单
 * 3. 安全边界：路径穿越、NTFS Junction 符号链接拦截、非法 CSS / 外链 / 转义注入、协议越界与 Range 206
 * 4. Mock 主题包加载、CSS Token 净化与 url() 重写、热切换、失效自动回退默认主题
 * 5. Mock 语音包加载、AppEventTracker 状态跃迁提取、PluginAudioBus 轮播 / 冷却节流 / 优先级抢占 / 静音与试听
 * 6. 本地文件夹与 ZIP 压缩包安全导入（含单顶层目录自动剥离、重名冲突保护、回滚与 zip-slip 拦截）
 * 7. 渲染层 theme-runtime 热切换与失败自动回退 + OverlayController 跨窗口主题同步
 *
 * 运行：node scripts/test-plugins.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { getPluginsDir, resolveAppPaths } = require(path.join(root, 'dist/main/paths.js'));
const {
  AppEventTracker,
  PluginManager,
  checkAppVersionCompat,
  parsePluginAssetUrl,
  resolvePluginProtocolRequest,
  sanitizeThemeCss,
  validatePluginDirectory,
} = require(path.join(root, 'dist/main/plugins/index.js'));
const { OverlayController } = require(path.join(root, 'dist/main/overlay-window.js'));
const { writeZipFile } = require(path.join(root, 'scripts/build-patch.js'));

const themeRuntime = await import('../ui/shared/theme-runtime.ts');
const audioBusMod = await import('../ui/shared/audio-bus.ts');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}
async function testAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(baseDir, map) {
  for (const [rel, content] of Object.entries(map)) {
    const dest = path.join(baseDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (Buffer.isBuffer(content)) fs.writeFileSync(dest, content);
    else fs.writeFileSync(dest, content, 'utf8');
  }
}

function createMockThemeFiles(id = 'theme-rhodes-gold', overrides = {}) {
  return {
    'plugin.json': JSON.stringify(
      {
        id,
        name: '罗德岛黑金主题',
        version: '1.0.0',
        apiVersion: 1,
        kind: 'theme',
        author: 'Rhodes Studio',
        description: '测试黑金主题包',
        compat: { appVersion: '>=0.3.0', gameVersions: ['*'] },
        entry: 'tokens.css',
        permissions: ['ui:tokens'],
        ...overrides.manifest,
      },
      null,
      2,
    ),
    'tokens.css':
      overrides.css ??
      `/* 黑金配色 */
:root {
  --ak-bg: #120f0a;
  --ak-surface: #1b160e;
  --ak-accent: #fbbf24;
  --ak-bg-image: url("assets/bg.webp");
}
.career {
  --accent: #f59e0b;
}
.ov-tactical {
  --ak-tactical-bg-rgb: 20, 16, 10;
}
`,
    'assets/bg.webp': overrides.bg ?? Buffer.from('RIFF\x12\x00\x00\x00WEBPVP8 mock'),
  };
}

function createMockVoiceFiles(id = 'voice-amiya-cn', overrides = {}) {
  return {
    'plugin.json': JSON.stringify(
      {
        id,
        name: '阿米娅战术播报',
        version: '1.2.0',
        apiVersion: 1,
        kind: 'voice',
        author: 'Rhodes Audio',
        description: '测试语音包',
        compat: { appVersion: '>=0.3.0' },
        entry: 'triggers.json',
        permissions: ['audio:events'],
        ...overrides.manifest,
      },
      null,
      2,
    ),
    'triggers.json':
      overrides.triggers ??
      JSON.stringify(
        {
          volumeScale: 1.0,
          defaultCooldownMs: 2000,
          triggers: [
            {
              event: 'round:prep_start',
              clips: ['audio/prep1.ogg', 'audio/prep2.ogg'],
              mode: 'sequential',
              priority: 40,
              cooldownMs: 3000,
              volume: 0.9,
            },
            {
              event: 'sim:leak_warning',
              clips: ['audio/leak.wav'],
              mode: 'random',
              priority: 80,
              cooldownMs: 5000,
              volume: 1.0,
              when: { minLeaks: 1 },
            },
            {
              event: 'boss:incoming',
              clips: ['audio/boss.mp3'],
              priority: 95,
              cooldownMs: 1000,
            },
            {
              event: 'round:battle_end',
              clips: ['audio/win.ogg'],
              priority: 50,
              cooldownMs: 1000,
              when: { win: true },
            },
            {
              event: 'bond:tier_up',
              clips: ['audio/bond.ogg'],
              priority: 60,
              cooldownMs: 1000,
              when: { minTier: 2 },
            },
          ],
        },
        null,
        2,
      ),
    'audio/prep1.ogg': Buffer.from('OggS-mock-prep-1'),
    'audio/prep2.ogg': Buffer.from('OggS-mock-prep-2'),
    'audio/leak.wav': Buffer.from('RIFF-mock-leak-wav'),
    'audio/boss.mp3': Buffer.from('ID3-mock-boss-mp3'),
    'audio/win.ogg': Buffer.from('OggS-mock-win'),
    'audio/bond.ogg': Buffer.from('OggS-mock-bond'),
  };
}

function readStreamAll(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

console.log('=== REQ-023 Phase A Plugin Framework Tests ===');

test('paths: pluginsDir 位于 userData 并与 resources/app-manifest.json 彻底解耦', () => {
  const packaged = resolveAppPaths({
    isPackaged: true,
    appRoot: 'C:/Apps/ak/resources/app',
    resourcesPath: 'C:/Apps/ak/resources',
    userDataDir: 'C:/Users/doc/AppData/Roaming/arknights-live',
    env: {},
    existsSync: () => false,
  });
  assert.equal(packaged.pluginsDir, path.resolve('C:/Users/doc/AppData/Roaming/arknights-live/plugins'));
  assert.equal(packaged.pluginsDir.startsWith(packaged.runtimeRoot), false, '插件目录绝不能落在 resources 下');
  assert.equal(
    getPluginsDir('C:/Users/doc/AppData/Roaming/arknights-live', { AK_PLUGINS_DIR: 'D:/MyPlugins' }),
    path.resolve('D:/MyPlugins'),
  );
  assert.equal(
    getPluginsDir('C:/Users/doc/AppData/Roaming/arknights-live', { AK_DATA_DIR: 'E:/AkData' }),
    path.resolve('E:/AkData/plugins'),
  );
});

test('PluginManager: 零插件启动不建冗余文件且保持零开销空状态', () => {
  const base = makeTempDir('ak-plg-empty-');
  const pluginsDir = path.join(base, 'plugins');
  try {
    const mgr = new PluginManager({ pluginsDir, currentAppVersion: '0.3.2' });
    assert.equal(fs.existsSync(pluginsDir), false, '零插件初始化不应主动创建空目录');
    assert.equal(mgr.hasActiveTheme(), false);
    assert.equal(mgr.hasActiveVoicePack(), false);
    const snap = mgr.getSnapshot();
    assert.deepEqual(snap.plugins, []);
    assert.equal(snap.activeTheme, null);
    assert.equal(snap.activeVoice, null);
    assert.equal(snap.fallbackNotice, null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('Mock 主题包加载、CSS Token 净化、热切换、持久化与失效自动回退', () => {
  const base = makeTempDir('ak-plg-theme-');
  const pluginsDir = path.join(base, 'plugins');
  try {
    writeFiles(path.join(pluginsDir, 'theme-rhodes-gold'), createMockThemeFiles('theme-rhodes-gold'));
    const pushed = [];
    const mgr = new PluginManager({
      pluginsDir,
      currentAppVersion: '0.3.2',
      onChange: (snap) => pushed.push(snap),
    });

    const snap0 = mgr.getSnapshot();
    assert.equal(snap0.plugins.length, 1);
    assert.equal(snap0.plugins[0].status, 'ready');
    assert.equal(snap0.plugins[0].stats.tokenCount, 6);
    assert.equal(snap0.activeTheme, null);

    // 启用主题
    const enableRes = mgr.setActiveTheme('theme-rhodes-gold');
    assert.equal(enableRes.ok, true);
    assert.equal(mgr.hasActiveTheme(), true);
    assert.equal(enableRes.snapshot.activeTheme.pluginId, 'theme-rhodes-gold');
    assert.match(
      enableRes.snapshot.activeTheme.css,
      /url\("ak-plugin:\/\/theme-rhodes-gold\/assets\/bg\.webp\?v=[0-9a-f]{8}"\)/,
    );
    const oldBgUrlMatch = enableRes.snapshot.activeTheme.css.match(/ak-plugin:\/\/[^"]+/);
    assert.ok(oldBgUrlMatch);
    assert.ok(pushed.length >= 1);

    // 第2轮审校回归 P1-4：覆盖图片素材后哈希 ?v=<hex> 自动变化，击穿 Blink MemoryCache
    fs.writeFileSync(path.join(pluginsDir, 'theme-rhodes-gold', 'assets', 'bg.webp'), Buffer.from('RIFF-updated-bg-v2'));
    const reloadedAfterImg = mgr.reload();
    const newBgUrlMatch = reloadedAfterImg.activeTheme.css.match(/ak-plugin:\/\/[^"]+/);
    assert.ok(newBgUrlMatch);
    assert.notEqual(newBgUrlMatch[0], oldBgUrlMatch[0], '替换图片后 ?v= 内容哈希必须变化以触发热刷新');
    assert.notEqual(reloadedAfterImg.activeTheme.revision, enableRes.snapshot.activeTheme.revision);

    // 第2轮审校回归 P1-1：独立 themeRevision / voiceRevision，调节音量不改变主题/语音版本，切主题不打断语音版本
    writeFiles(path.join(pluginsDir, 'voice-independent'), createMockVoiceFiles('voice-independent'));
    mgr.reload();
    assert.equal(mgr.setActiveVoice('voice-independent').ok, true);
    const revBeforeThemeToggle = mgr.getSnapshot().activeVoice.revision;
    const themeRevBeforeAudio = mgr.getSnapshot().activeTheme.revision;
    mgr.setAudioSettings({ volume: 0.65 }, { deferSave: true });
    assert.equal(mgr.getSnapshot().activeTheme.revision, themeRevBeforeAudio, '调音量不得递增 themeRevision');
    assert.equal(mgr.getSnapshot().activeVoice.revision, revBeforeThemeToggle, '调音量不得递增 voiceRevision');
    mgr.flushRegistrySave();
    mgr.setActiveTheme(null);
    assert.equal(mgr.getSnapshot().activeVoice.revision, revBeforeThemeToggle, '切主题不得递增 voiceRevision');
    mgr.setActiveTheme('theme-rhodes-gold');
    assert.equal(mgr.getSnapshot().activeVoice.revision, revBeforeThemeToggle, '重开主题不得递增 voiceRevision');

    // 持久化校验：重启新实例后自动恢复启用状态
    const mgr2 = new PluginManager({ pluginsDir, currentAppVersion: '0.3.2' });
    assert.equal(mgr2.getSnapshot().activeThemeId, 'theme-rhodes-gold');
    assert.equal(mgr2.hasActiveTheme(), true);

    // 模拟磁盘上的已启用主题被改坏 -> reload 自动回退默认主题并产出 fallbackNotice
    fs.writeFileSync(
      path.join(pluginsDir, 'theme-rhodes-gold', 'tokens.css'),
      '@import url("https://evil.example/a.css"); :root { --ak-bg: #000; }',
      'utf8',
    );
    const snapAfterBreak = mgr2.reload();
    assert.equal(snapAfterBreak.activeThemeId, null);
    assert.equal(snapAfterBreak.activeTheme, null);
    assert.ok(snapAfterBreak.fallbackNotice && snapAfterBreak.fallbackNotice.includes('已自动回退默认主题'));
    assert.equal(snapAfterBreak.plugins[0].status, 'error');

    // registry.json 已被更新为 null，避免反复报错
    const savedReg = JSON.parse(fs.readFileSync(path.join(pluginsDir, 'registry.json'), 'utf8'));
    assert.equal(savedReg.activeThemeId, null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('安全边界与错误隔离：坏 JSON、路径穿越、非法 CSS 注入、越权、符号链接与未来 kind', () => {
  const base = makeTempDir('ak-plg-sec-');
  const pluginsDir = path.join(base, 'plugins');
  try {
    // 1. 合法主题包（应不受同级坏插件影响）
    writeFiles(path.join(pluginsDir, 'theme-good'), createMockThemeFiles('theme-good'));
    // 2. 损坏 JSON
    writeFiles(path.join(pluginsDir, 'broken-json'), { 'plugin.json': '{ invalid json' });
    // 3. 目录名与 id 不一致
    writeFiles(path.join(pluginsDir, 'wrong-folder'), createMockThemeFiles('theme-other-id'));
    // 4. 越权权限声明
    writeFiles(
      path.join(pluginsDir, 'theme-bad-perm'),
      createMockThemeFiles('theme-bad-perm', { manifest: { permissions: ['ui:tokens', 'input:click'] } }),
    );
    // 5. entry 路径穿越
    writeFiles(
      path.join(pluginsDir, 'theme-traversal'),
      createMockThemeFiles('theme-traversal', { manifest: { entry: '../secret.css' } }),
    );
    // 6. 未来扩展点 kind（overlay-widget / sim-backend） -> 应识别为 unsupported 而非 error
    writeFiles(path.join(pluginsDir, 'widget-future'), {
      'plugin.json': JSON.stringify({
        id: 'widget-future',
        name: '未来挂件',
        version: '0.1.0',
        apiVersion: 1,
        kind: 'overlay-widget',
        entry: 'widget.json',
        permissions: ['ui:overlay-readonly'],
      }),
    });
    // 7. 版本不兼容 -> unsupported
    writeFiles(
      path.join(pluginsDir, 'theme-future-ver'),
      createMockThemeFiles('theme-future-ver', { manifest: { compat: { appVersion: '>=9.0.0' } } }),
    );
    // 8. 恶意语音包音频路径穿越
    writeFiles(
      path.join(pluginsDir, 'voice-traversal'),
      createMockVoiceFiles('voice-traversal', {
        triggers: JSON.stringify({
          triggers: [{ event: 'match:start', clips: ['../../windows/win.ini'] }],
        }),
      }),
    );

    // 9. NTFS Junction 逃逸检测（在 Windows 无需管理员即可创建目录联接）
    const outsideSecret = path.join(base, 'outside-secret');
    writeFiles(outsideSecret, { 'leak.webp': Buffer.from('secret-image') });
    const symlinkPlugin = path.join(pluginsDir, 'theme-junction');
    writeFiles(symlinkPlugin, {
      'plugin.json': JSON.stringify({
        id: 'theme-junction',
        name: '联接穿越测试',
        version: '1.0.0',
        apiVersion: 1,
        kind: 'theme',
        entry: 'tokens.css',
        permissions: ['ui:tokens'],
      }),
      'tokens.css': ':root { --ak-bg-image: url("assets/leak.webp"); }',
    });
    let junctionCreated = false;
    try {
      fs.symlinkSync(outsideSecret, path.join(symlinkPlugin, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
      junctionCreated = true;
    } catch {
      // 某些受限环境无法创建 symlink 时跳过该子断言
    }

    const mgr = new PluginManager({ pluginsDir, currentAppVersion: '0.3.2' });
    const byDir = new Map(mgr.getSnapshot().plugins.map((p) => [p.dirName, p]));

    assert.equal(byDir.get('theme-good')?.status, 'ready');
    assert.equal(byDir.get('broken-json')?.status, 'error');
    assert.equal(byDir.get('wrong-folder')?.status, 'error');
    assert.equal(byDir.get('theme-bad-perm')?.status, 'error');
    assert.equal(byDir.get('theme-traversal')?.status, 'error');
    assert.equal(byDir.get('voice-traversal')?.status, 'error');
    assert.equal(byDir.get('widget-future')?.status, 'unsupported');
    assert.equal(byDir.get('theme-future-ver')?.status, 'unsupported');
    if (junctionCreated) {
      assert.equal(byDir.get('theme-junction')?.status, 'error', '必须拦截目录联接/符号链接');
    }

    // 坏插件存在时仍可正常启用合法主题
    assert.equal(mgr.setActiveTheme('theme-good').ok, true);
    assert.equal(mgr.setActiveTheme('broken-json').ok, false);
    assert.equal(mgr.setActiveTheme('widget-future').ok, false);

    // 针对 CSS 净化器的攻击向量逐一验证（全部 fail-closed）
    const goodDir = path.join(pluginsDir, 'theme-good');
    const evilSamples = [
      '@import "https://evil.test/x.css"; :root { --ak-bg: #000; }',
      'body { display: none; }',
      ':root { display: none; }',
      ':root { --ak-bg: url("https://evil.test/bg.png"); }',
      ':root { --ak-bg: url("javascript:alert(1)"); }',
      ':root { --ak-bg: url("data:image/png;base64,AAAA"); }',
      ':root { --ak-bg: expression(alert(1)); }',
      ':root { --ak-bg: \\75rl(https://evil.test/a.png); }',
      ':root { --ak-bg: "</style><script>alert(1)</script>"; }',
      ':root { --ak-bg: url("ak-plugin://other-plugin/assets/bg.webp"); }',
      ':root { --ak-bg: url("../broken-json/plugin.json"); }',
      '/* unclosed comment :root { --ak-bg: #111; }',
      'input[value^="a"] { --ak-bg: #111; }',
      // 第1轮审校回归：P0-1 \f 换页符断串突破、P0-2 image-set 裸串绕过、任意外链协议、分号注入
      ':root { --ak-x: "\x0c; display: none !important; --ak-y: "; }',
      ':root { --ak-bg-image: image-set("/C:/Users/demo/secret.png" 1x); }',
      ':root { --ak-bg-image: -webkit-image-set("../../../app.asar/secret.png" 1x); }',
      ':root { --ak-bg-image: url("blob:null/1234"); }',
      ':root { --ak-x: "a; display: none"; }',
    ];
    for (const css of evilSamples) {
      const res = sanitizeThemeCss(css, 'theme-good', goodDir);
      assert.equal(res.ok, false, `必须拦截恶意 CSS: ${css}`);
    }

    // 第1轮审校回归 P1-6：合法多行 linear-gradient、引号内 /* */、文件名含括号的 url() 应正常通过并编码括号
    writeFiles(goodDir, { 'assets/bg (dark).webp': Buffer.from('RIFF\x12\x00\x00\x00WEBPVP8 dark') });
    const legCss = `:root {
      --ak-grad: linear-gradient(
        180deg,
        rgba(12, 16, 22, 0.9),
        rgba(20, 24, 30, 0.8)
      );
      --ak-bg-image: url("assets/bg (dark).webp");
    }`;
    const legRes = sanitizeThemeCss(legCss, 'theme-good', goodDir);
    assert.equal(legRes.ok, true, legRes.errors.join('; '));
    assert.ok(legRes.css.includes('assets/bg%20%28dark%29.webp'));

    // 第1轮审校回归 P1-7：Windows 保留名与纯数字/十六进制 IPv4 形态 ID 必须拒绝
    for (const badId of ['con', 'nul', 'com1', 'lpt9', '12345', '0x10']) {
      const badDir = path.join(pluginsDir, badId);
      const v = validatePluginDirectory(goodDir, { currentAppVersion: '0.3.2', requireDirNameMatchId: false });
      assert.equal(v.record.status, 'ready');
      assert.equal(parsePluginAssetUrl(`ak-plugin://${badId}/assets/bg.webp`), null, `必须拒绝保留/数字 ID: ${badId}`);
      void badDir;
    }

    // 第1轮审校回归 P1-9：尝试启用已被改坏的主题 B 时，不得误关当前健康的主题 A
    writeFiles(path.join(pluginsDir, 'theme-b'), createMockThemeFiles('theme-b'));
    mgr.reload();
    assert.equal(mgr.setActiveTheme('theme-good').ok, true);
    fs.writeFileSync(path.join(pluginsDir, 'theme-b', 'tokens.css'), 'body { display: none; }', 'utf8');
    const badSwitch = mgr.setActiveTheme('theme-b');
    assert.equal(badSwitch.ok, false);
    assert.equal(badSwitch.snapshot.activeThemeId, 'theme-good', '启用坏插件 B 失败时必须保留原健康主题 A');

    // compat.appVersion 语义测试
    assert.equal(checkAppVersionCompat('>=0.3.0 <1.0.0', '0.3.2').ok, true);
    assert.equal(checkAppVersionCompat('^0.3.0', '0.3.9').ok, true);
    assert.equal(checkAppVersionCompat('^0.3.0', '0.4.0').ok, false);
    assert.equal(checkAppVersionCompat('>=0.4.0', '0.3.2').ok, false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

await testAsync('ak-plugin:// 协议处理器：白名单 MIME、Range 206 与非法路径拦截', async () => {
  const base = makeTempDir('ak-plg-proto-');
  const pluginsDir = path.join(base, 'plugins');
  try {
    writeFiles(path.join(pluginsDir, 'voice-amiya-cn'), createMockVoiceFiles('voice-amiya-cn'));
    writeFiles(path.join(pluginsDir, 'voice-amiya-cn'), {
      'audio/evil.svg': '<svg><script/></svg>',
      'audio/cross-kind.png': Buffer.from('PNG-data'),
    });
    const mgr = new PluginManager({ pluginsDir, currentAppVersion: '0.3.2' });

    // 未启用插件默认不可经 ak-plugin:// 访问（最小权限原则）
    assert.equal(resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/prep1.ogg', mgr).status, 404);
    assert.equal(mgr.setActiveVoice('voice-amiya-cn').ok, true);

    // 语音包不得跨类型对外提供图片文件（仅放行音频 MIME）
    assert.equal(resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/cross-kind.png', mgr).status, 403);

    // 正常 200 GET
    const res200 = resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/prep1.ogg', mgr);
    assert.equal(res200.status, 200);
    assert.equal(res200.headers['Content-Type'], 'audio/ogg');
    assert.equal(res200.headers['Accept-Ranges'], 'bytes');
    assert.equal(res200.headers['X-Content-Type-Options'], 'nosniff');
    const fullBuf = await readStreamAll(res200.body);
    assert.equal(fullBuf.toString('utf8'), 'OggS-mock-prep-1');

    // 正常 206 Range
    const res206 = resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/prep1.ogg', mgr, {
      rangeHeader: 'bytes=0-3',
    });
    assert.equal(res206.status, 206);
    assert.equal(res206.headers['Content-Range'], `bytes 0-3/${fullBuf.length}`);
    assert.equal((await readStreamAll(res206.body)).toString('utf8'), 'OggS');

    // 416 超范围 Range
    const res416 = resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/prep1.ogg', mgr, {
      rangeHeader: 'bytes=999-1000',
    });
    assert.equal(res416.status, 416);

    // 禁止读取非白名单扩展名（.json / .svg）
    assert.equal(resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/plugin.json', mgr).status, 403);
    assert.equal(resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/evil.svg', mgr).status, 403);

    // 禁止路径穿越 / 双重编码 / 非法 query / 未知插件 / 非 GET；仅放行 ?v=<hex> 版本参数
    assert.equal(parsePluginAssetUrl('ak-plugin://voice-amiya-cn/%2e%2e/registry.json'), null);
    assert.equal(parsePluginAssetUrl('ak-plugin://voice-amiya-cn/audio/prep1.ogg?foo=1'), null);
    assert.deepEqual(parsePluginAssetUrl('ak-plugin://voice-amiya-cn/audio/prep1.ogg?v=a1b2c3d4'), {
      pluginId: 'voice-amiya-cn',
      relPath: 'audio/prep1.ogg',
    });
    assert.equal(resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/%2e%2e/registry.json', mgr).status, 400);
    assert.equal(resolvePluginProtocolRequest('ak-plugin://not-installed/audio/prep1.ogg', mgr).status, 404);
    assert.equal(
      resolvePluginProtocolRequest('ak-plugin://voice-amiya-cn/audio/prep1.ogg', mgr, { method: 'POST' }).status,
      405,
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('AppEventTracker + PluginAudioBus：事件提取、条件过滤、轮播、冷却节流、抢占与静音', () => {
  const base = makeTempDir('ak-plg-voice-');
  const pluginsDir = path.join(base, 'plugins');
  try {
    writeFiles(path.join(pluginsDir, 'voice-amiya-cn'), createMockVoiceFiles('voice-amiya-cn'));
    const mgr = new PluginManager({ pluginsDir, currentAppVersion: '0.3.2' });
    const res = mgr.setActiveVoice('voice-amiya-cn');
    assert.equal(res.ok, true);
    const activeVoice = res.snapshot.activeVoice;
    assert.ok(activeVoice);
    assert.equal(activeVoice.sampleClipUrl, 'ak-plugin://voice-amiya-cn/audio/prep1.ogg');

    // 1. 状态跃迁事件提取器测试
    const tracker = new AppEventTracker();
    const baseState = {
      gameVersion: 'V3_1_1',
      modeId: 'mode_single_15',
      mapId: 'map_1',
      boss: null,
      damage: [],
      round: 0,
      phase: 'idle',
      gold: 0,
      term: 1,
      price: 2,
      hp: 10,
      maxHp: 10,
      shop: [],
      shopSlots: 5,
      note: '',
      options: null,
      picked: null,
      decision: null,
      board: [],
      bench: [],
      beq: [],
      players: [],
      battle: null,
      assistance: null,
      assistances: [],
      syncedAt: null,
      mySeat: 1,
      viewingSeat: null,
      prepReady: false,
      layoutPending: false,
      command: null,
      commandChoices: null,
      wave: null,
      wavePlan: [],
      plannedBosses: { normal: { name: '腐败骑士' }, hidden: { name: '渎罪奇美拉' } },
      bounty: null,
      extraEnemies: [],
      enemyPool: null,
      covenants: [],
      covenantAttribution: null,
      predictedLayers: null,
      banPool: null,
    };

    assert.deepEqual(tracker.onViewState(baseState, 1000), []);
    // 第2轮审校回归 P0-2：赛前选人 prematch（round=0）不触发 match:start，避免选人+开局重复触发
    assert.deepEqual(tracker.onViewState({ ...baseState, round: 0, phase: 'prematch' }, 1500), []);
    const ev1 = tracker.onViewState({ ...baseState, round: 1, phase: 'prep' }, 2000);
    assert.deepEqual(
      ev1.map((e) => e.type),
      ['match:start', 'round:prep_start'],
    );

    // 第2轮审校回归 P0-2：idle 后直接中途切入 R8 必须自动 prime 不刷历史事件
    const midJoinTracker = new AppEventTracker();
    assert.deepEqual(midJoinTracker.onViewState(baseState, 1000), []);
    assert.deepEqual(
      midJoinTracker.onViewState(
        {
          ...baseState,
          round: 8,
          phase: 'prep',
          covenants: [{ id: 'kazimierz', name: '卡西米尔', tiers: [3, 6], tier: 2, count: 6, stack: true, stackCount: 0, source: 'server', syncedAt: 1, active: true, units: [] }],
        },
        2000,
      ),
      [],
      'idle 后中途切入 R8 不得喷发历史事件',
    );

    // 盟约升阶（仅本机视角触发，观战队友不触发）
    const evTeammate = tracker.onViewState(
      {
        ...baseState,
        round: 1,
        phase: 'prep',
        viewingSeat: 2,
        covenants: [{ id: 'kazimierz', name: '卡西米尔', tiers: [3, 6], tier: 2, count: 6, stack: true, stackCount: 0, source: 'server', syncedAt: 1, active: true, units: [] }],
      },
      2500,
    );
    assert.deepEqual(evTeammate, [], '观战队友不应触发本机盟约升阶事件');

    const evBond = tracker.onViewState(
      {
        ...baseState,
        round: 1,
        phase: 'prep',
        viewingSeat: null,
        covenants: [{ id: 'kazimierz', name: '卡西米尔', tiers: [3, 6], tier: 2, count: 6, stack: true, stackCount: 0, source: 'server', syncedAt: 1, active: true, units: [] }],
      },
      3000,
    );
    assert.deepEqual(evBond.map((e) => e.type), ['bond:tier_up']);
    assert.equal(evBond[0].tier, 2);

    // 第2轮审校回归 P1-5：休整期临时撤下又放回同档盟约不重复播报 bond:tier_up
    assert.deepEqual(
      tracker.onViewState(
        {
          ...baseState,
          round: 1,
          phase: 'prep',
          covenants: [{ id: 'kazimierz', name: '卡西米尔', tiers: [3, 6], tier: 1, count: 3, stack: true, stackCount: 0, source: 'server', syncedAt: 2, active: true, units: [] }],
        },
        3020,
      ),
      [],
    );
    assert.deepEqual(
      tracker.onViewState(
        {
          ...baseState,
          round: 1,
          phase: 'prep',
          covenants: [{ id: 'kazimierz', name: '卡西米尔', tiers: [3, 6], tier: 2, count: 6, stack: true, stackCount: 0, source: 'server', syncedAt: 3, active: true, units: [] }],
        },
        3040,
      ),
      [],
      '同局重复达到已触发过的档位不得刷屏',
    );

    // Sim 漏怪预警（仅休整期自身非未来波次非 stale 且无 actualBattle 时触发，且同回合不重复刷屏）
    const simLeak = {
      available: true,
      enabled: true,
      seeds: 10,
      status: 'ready',
      reason: '',
      round: 1,
      currentRound: 1,
      isFutureWave: false,
      seat: 1,
      isSelf: true,
      stale: false,
      error: '',
      result: { round: 1, meanLeaks: 1.4, actualBattle: null },
    };
    assert.deepEqual(tracker.onSimState(simLeak, 3100).map((e) => e.type), ['sim:leak_warning']);
    assert.deepEqual(tracker.onSimState(simLeak, 3200), [], '相同漏怪值不应重复播报');
    assert.deepEqual(tracker.onSimState({ ...simLeak, isSelf: false }, 3300), [], '队友推演不应触发本机预警');
    assert.deepEqual(tracker.onSimState({ ...simLeak, result: { round: 1, meanLeaks: 2.2, actualBattle: { kills: 5, leaks: 0, loss: 0 } } }, 3350), [], '战后带 actualBattle 不得再报战前预警');
    assert.deepEqual(tracker.onSimState({ ...simLeak, result: { round: 1, meanLeaks: 2.2, actualBattle: null } }, 3400).map((e) => e.type), ['sim:leak_warning']);

    // 开战 -> 结算 -> R14 Boss -> R14 团灭判定 win:false + 无 idle 连续下一局重置
    assert.deepEqual(tracker.onViewState({ ...baseState, round: 1, phase: 'battle' }, 4000).map((e) => e.type), ['round:battle_start']);
    assert.deepEqual(tracker.onSimState({ ...simLeak, result: { round: 1, meanLeaks: 5.0, actualBattle: null } }, 4100), [], '开战阶段不得触发战前漏怪预警');
    const evEnd = tracker.onViewState({ ...baseState, round: 1, phase: 'waiting', battle: { kills: 10, leaks: 0, loss: 0 } }, 5000);
    assert.deepEqual(evEnd.map((e) => e.type), ['round:battle_end']);
    assert.equal(evEnd[0].win, true);

    const evBoss = tracker.onViewState({ ...baseState, round: 14, phase: 'prep' }, 6000);
    assert.deepEqual(evBoss.map((e) => e.type), ['boss:incoming', 'round:prep_start']);
    assert.equal(evBoss[0].bossName, '腐败骑士');

    // 第2轮审校回归 P0-2：R14 Boss 团灭（个人 hp=27 仍 > 0，但 boss.hp > 0 且非隐秘）必须判 win: false
    const evBossLoss = tracker.onViewState(
      { ...baseState, round: 14, phase: 'result', hp: 27, boss: { round: 14, name: '腐败骑士', hp: 50000, maxHp: 300000, teamHp: 0, hidden: false } },
      7000,
    );
    assert.deepEqual(evBossLoss.map((e) => e.type), ['match:end']);
    assert.equal(evBossLoss[0].win, false);

    // 第2轮审校回归 P1-5：不经 idle 直接切到下一局 R1，应完整重置并重新触发 match:start + bond:tier_up
    const evNextMatch = tracker.onViewState({ ...baseState, round: 1, phase: 'prep' }, 7500);
    assert.deepEqual(evNextMatch.map((e) => e.type), ['match:start', 'round:prep_start']);

    // 预留倒计时去重
    assert.equal(tracker.emitPrepCountdown(5, 9.2, 8000).length, 1);
    assert.equal(tracker.emitPrepCountdown(5, 9.1, 8100).length, 0);

    // 中途 prime 不回放历史事件
    const midTracker = new AppEventTracker();
    midTracker.prime({ ...baseState, round: 8, phase: 'prep' });
    assert.deepEqual(midTracker.onViewState({ ...baseState, round: 8, phase: 'prep' }, 9000), []);

    // 2. PluginAudioBus 播放/冷却/轮播/抢占/静音测试
    let clock = 10000;
    const played = [];
    const players = [];
    const bus = new audioBusMod.PluginAudioBus({
      now: () => clock,
      createPlayer: (url) => {
        const p = {
          url,
          volume: 1,
          paused: false,
          onended: null,
          onerror: null,
          play() {
            played.push({ url, volume: p.volume, at: clock });
            return Promise.resolve();
          },
          pause() {
            p.paused = true;
          },
        };
        players.push(p);
        return p;
      },
    });

    // 零语音包时零 Audio 对象创建
    assert.equal(bus.dispatch({ type: 'round:prep_start', timestamp: clock }).reason, 'no-voice-pack');
    assert.equal(players.length, 0);

    // 启用语音包
    bus.configure(activeVoice, { muted: false, volume: 0.5 });

    // 顺序轮播 + 冷却节流
    const d1 = bus.dispatch({ type: 'round:prep_start', timestamp: clock, round: 1 });
    assert.equal(d1.queued, true);
    assert.equal(d1.clipUrl, 'ak-plugin://voice-amiya-cn/audio/prep1.ogg');
    assert.equal(played.length, 1);
    assert.ok(Math.abs(played[0].volume - 0.45) < 1e-6);

    // 第2轮审校回归 P1-2：播放中途调大主音量时必须保留该规则的 ruleVolume (0.9)，不能直接覆盖成裸主音量
    bus.configure(activeVoice, { muted: false, volume: 0.8 });
    assert.ok(Math.abs(players[0].volume - 0.72) < 1e-6, `期望 0.8 * 0.9 = 0.72，实际 ${players[0].volume}`);
    bus.configure(activeVoice, { muted: false, volume: 0.5 });

    // 冷却期内再次触发被拦截
    clock += 1000;
    const dCool = bus.dispatch({ type: 'round:prep_start', timestamp: clock, round: 2 });
    assert.equal(dCool.queued, false);
    assert.equal(dCool.reason, 'cooldown');

    // 高优先级 Boss 事件（priority 95 vs 当前 40）应打断当前播放
    const dBoss = bus.dispatch({ type: 'boss:incoming', timestamp: clock, round: 14 });
    assert.equal(dBoss.queued, true);
    assert.equal(players[0].paused, true, '低优先级播放应被高优先级打断');
    assert.equal(played.at(-1).url, 'ak-plugin://voice-amiya-cn/audio/boss.mp3');

    // 播完后推进时钟超过 3000ms，顺序轮播应切到 prep2.ogg
    players.at(-1).onended();
    clock += 4000;
    const d2 = bus.dispatch({ type: 'round:prep_start', timestamp: clock, round: 3 });
    assert.equal(d2.queued, true);
    assert.equal(d2.clipUrl, 'ak-plugin://voice-amiya-cn/audio/prep2.ogg');

    // 条件过滤：when.win=true 时输掉不播
    assert.equal(
      bus.dispatch({ type: 'round:battle_end', timestamp: clock, round: 3, leaks: 2, win: false }).reason,
      'no-match',
    );
    // 静音短路且停止当前播放
    bus.configure(activeVoice, { muted: true, volume: 0.5 });
    assert.equal(players.at(-1).paused, true);
    assert.equal(bus.dispatch({ type: 'boss:incoming', timestamp: clock + 5000, round: 15 }).reason, 'muted');

    // 试听无视冷却
    assert.equal(bus.previewClip(activeVoice.sampleClipUrl, activeVoice.volumeScale), true);
    assert.equal(played.at(-1).url, activeVoice.sampleClipUrl);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('文件夹与 ZIP 导入：校验、冲突保护、覆盖、单顶层目录剥离与 zip-slip 拦截', () => {
  const base = makeTempDir('ak-plg-import-');
  const pluginsDir = path.join(base, 'plugins');
  try {
    const mgr = new PluginManager({ pluginsDir, currentAppVersion: '0.3.2' });

    // 1. 文件夹导入（源目录名与 id 不同也应按 manifest.id 规范落盘）
    const srcFolder = path.join(base, 'SomeDownloadedTheme');
    writeFiles(srcFolder, createMockThemeFiles('theme-rhodes-gold'));
    const imp1 = mgr.importFromFolder(srcFolder);
    assert.equal(imp1.ok, true);
    assert.equal(imp1.pluginId, 'theme-rhodes-gold');
    assert.equal(fs.existsSync(path.join(pluginsDir, 'theme-rhodes-gold', 'plugin.json')), true);

    // 重名默认返回 conflict 而不覆盖
    const impDup = mgr.importFromFolder(srcFolder);
    assert.equal(impDup.ok, false);
    assert.equal(impDup.conflict?.pluginId, 'theme-rhodes-gold');

    // 显式 overwrite=true 覆盖升级
    writeFiles(srcFolder, createMockThemeFiles('theme-rhodes-gold', { manifest: { version: '2.0.0' } }));
    const impOverwrite = mgr.importFromFolder(srcFolder, { overwrite: true });
    assert.equal(impOverwrite.ok, true);
    assert.equal(
      mgr.getSnapshot().plugins.find((p) => p.id === 'theme-rhodes-gold')?.manifest?.version,
      '2.0.0',
    );

    // 2. ZIP 导入（带单顶层目录 + macOS Finder __MACOSX/.DS_Store 冗余条目自动剥离）
    const voiceFiles = createMockVoiceFiles('voice-zip-demo');
    const zipPath = path.join(base, 'voice-pack.zip');
    writeZipFile(
      zipPath,
      [
        ...Object.entries(voiceFiles).map(([rel, content]) => ({
          zipPath: `wrapped-folder/${rel}`,
          data: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'),
        })),
        { zipPath: '__MACOSX/wrapped-folder/._plugin.json', data: Buffer.from('mac-meta') },
        { zipPath: 'wrapped-folder/.DS_Store', data: Buffer.from('ds-store') },
      ],
    );
    const impZip = mgr.importFromZip(zipPath);
    assert.equal(impZip.ok, true, impZip.error);
    assert.equal(impZip.pluginId, 'voice-zip-demo');
    assert.equal(mgr.setActiveVoice('voice-zip-demo').ok, true);

    // 3. 含路径穿越的恶意 ZIP 必须被拒绝
    const evilZipPath = path.join(base, 'evil.zip');
    writeZipFile(evilZipPath, [{ zipPath: '../pwned.txt', data: Buffer.from('boom') }]);
    const impEvil = mgr.importFromZip(evilZipPath);
    assert.equal(impEvil.ok, false);
    assert.equal(fs.existsSync(path.join(base, 'pwned.txt')), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('渲染层 theme-runtime 热切换、错误自动回退与 OverlayController 跨窗同步', () => {
  // 构造最小模拟 DOM
  function createFakeDocument(throwOnAppend = false) {
    const byId = new Map();
    const doc = {
      documentElement: {
        dataset: {},
        removeAttribute(name) {
          if (name === 'data-ak-theme') delete this.dataset.akTheme;
        },
      },
      head: {
        appendChild(el) {
          if (throwOnAppend) throw new Error('DOM write blocked');
          byId.set(el.id, el);
          return el;
        },
      },
      getElementById(id) {
        return byId.get(id) ?? null;
      },
      createElement() {
        const el = {
          id: '',
          textContent: '',
          attrs: {},
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
          remove() {
            byId.delete(this.id);
          },
        };
        return el;
      },
    };
    return doc;
  }

  const doc = createFakeDocument();
  // 应用合法主题（含第3轮审校回归：--ak-data / --ui-chrome / --ak-file 等合法自定义属性不得被误杀）
  const r1 = themeRuntime.applyPluginTheme(
    {
      pluginId: 'theme-a',
      name: 'A',
      version: '1.0.0',
      css: ':root {\n  --ak-accent: #ff00aa;\n  --ak-data: #112233;\n  --ui-chrome: #223344;\n  --ak-file: #334455;\n}\n',
      tokenCount: 4,
      warnings: [],
      revision: 1,
    },
    doc,
  );
  assert.equal(r1.ok, true);
  assert.equal(doc.documentElement.dataset.akTheme, 'theme-a');
  assert.ok(doc.getElementById(themeRuntime.PLUGIN_THEME_STYLE_ID)?.textContent.includes('#ff00aa'));

  // 渲染层纵深校验拦截非法 CSS（含贪婪引号跨行绕过与 \f 换页符）并回退清空残留
  const rBad = themeRuntime.applyPluginTheme(
    {
      pluginId: 'theme-bad',
      name: 'Bad',
      version: '1.0.0',
      css: ':root { --a: url("ak-plugin://theme-bad/a) } @import \'https://evil.test/x.css\'; :root { --b: "); }',
      tokenCount: 1,
      warnings: [],
      revision: 2,
    },
    doc,
  );
  assert.equal(rBad.ok, false);
  assert.equal(doc.documentElement.dataset.akTheme, undefined);
  assert.equal(doc.getElementById(themeRuntime.PLUGIN_THEME_STYLE_ID), null);

  const rFormFeed = themeRuntime.applyPluginTheme(
    {
      pluginId: 'theme-ff',
      name: 'FF',
      version: '1.0.0',
      css: ':root { --ak-x: "\x0c; display: none; --ak-y: "; }',
      tokenCount: 1,
      warnings: [],
      revision: 2,
    },
    doc,
  );
  assert.equal(rFormFeed.ok, false);

  // DOM 异常同样安全回退
  const brokenDoc = createFakeDocument(true);
  const rThrow = themeRuntime.applyPluginTheme(
    {
      pluginId: 'theme-a',
      name: 'A',
      version: '1.0.0',
      css: ':root { --ak-accent: #fff; }',
      tokenCount: 1,
      warnings: [],
      revision: 3,
    },
    brokenDoc,
  );
  assert.equal(rThrow.ok, false);

  // OverlayController 跨窗热同步（overlay + rail 窗口均收到缓存与实时推送）
  const sentOverlay = [];
  const sentRail = [];
  let createdIdx = 0;
  const makeMockWin = (sink) => ({
    isDestroyed: () => false,
    isVisible: () => false,
    showInactive() {},
    hide() {},
    destroy() {},
    setMenu() {},
    loadFile() {},
    on() {},
    removeAllListeners() {},
    setBounds() {},
    setAlwaysOnTop() {},
    setIgnoreMouseEvents() {},
    setVisibleOnAllWorkspaces() {},
    setFocusable() {},
    getNativeWindowHandle: () => Buffer.alloc(8),
    webContents: {
      send: (ch, payload) => sink.push({ ch, payload }),
      on() {},
    },
  });
  const tmpPrefs = path.join(makeTempDir('ak-ov-theme-'), 'overlay-prefs.json');
  try {
    const ctrl = new OverlayController({
      createWindow: () => makeMockWin(createdIdx++ === 0 ? sentOverlay : sentRail),
      displays: {
        screenToDipRect: (_w, r) => r,
        getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
        getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
      },
      watch: () => () => {},
      overlayHtml: 'o.html',
      overlayPreload: 'o.js',
      railHtml: 'r.html',
      railPreload: 'r.js',
      preferencesFile: tmpPrefs,
    });
    const theme1 = { pluginId: 'theme-a', name: 'A', version: '1.0.0', css: ':root { --ak-accent: #123456; }', tokenCount: 1, warnings: [], revision: 1 };
    ctrl.updatePluginTheme(theme1);
    ctrl.startPreview();
    ctrl.overlayRendererReady();
    ctrl.railRendererReady();
    assert.deepEqual(sentOverlay.find((m) => m.ch === 'overlay:plugin-theme')?.payload, theme1);
    assert.deepEqual(sentRail.find((m) => m.ch === 'rail:plugin-theme')?.payload, theme1);

    // 运行中热切换到默认主题（null）
    ctrl.updatePluginTheme(null);
    assert.equal(sentOverlay.filter((m) => m.ch === 'overlay:plugin-theme').at(-1)?.payload, null);
    assert.equal(sentRail.filter((m) => m.ch === 'rail:plugin-theme').at(-1)?.payload, null);
    ctrl.dispose();
  } finally {
    fs.rmSync(path.dirname(tmpPrefs), { recursive: true, force: true });
  }
});

console.log(`ALL ${passed} plugin framework tests passed!`);
