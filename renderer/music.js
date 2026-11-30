'use strict';

/**
 * 本地音乐播放器（渲染进程）
 * 三层界面：底部 mini 条 → 从底部升起的抽屉 → 圆形扩散全屏
 * 只播放本地文件；歌词从同名 .lrc / 内嵌标签自动识别
 */
(() => {
  const api = window.album;
  if (!api || !api.music) return;

  /* ───────────────────────────── 图标 ───────────────────────────── */

  const svg = (d, extra) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${extra || ''}>${d}</svg>`;
  const I = {
    music: svg('<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>'),
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.2c0-.8.9-1.3 1.6-.9l10 6.7c.7.4.7 1.4 0 1.9l-10 6.7c-.7.5-1.6 0-1.6-.9z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6.6" y="5" width="3.6" height="14" rx="1.4" fill="currentColor"/><rect x="13.8" y="5" width="3.6" height="14" rx="1.4" fill="currentColor"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><rect x="4.6" y="5" width="2.2" height="14" rx="1.1" fill="currentColor"/><path d="M19 5.6c0-.8-.9-1.2-1.5-.8l-9 6.4c-.6.4-.6 1.2 0 1.6l9 6.4c.6.4 1.5 0 1.5-.8z" fill="currentColor"/></svg>',
    next: '<svg viewBox="0 0 24 24"><rect x="17.2" y="5" width="2.2" height="14" rx="1.1" fill="currentColor"/><path d="M5 5.6c0-.8.9-1.2 1.5-.8l9 6.4c.6.4.6 1.2 0 1.6l-9 6.4c-.6.4-1.5 0-1.5-.8z" fill="currentColor"/></svg>',
    shuffle: svg('<path d="M17 3.5 21 7l-4 3.5"/><path d="M3 7h3.6c1.3 0 2.5.6 3.3 1.7l4.2 5.6c.8 1.1 2 1.7 3.3 1.7H21"/><path d="M17 16.5 21 20l-4 3.5" transform="translate(0,-3.5)"/><path d="M3 17h3.6c1.3 0 2.5-.6 3.3-1.7l1.2-1.6"/>'),
    repeat: svg('<path d="M16.5 2.5 20.5 6l-4 3.5"/><path d="M3.5 12V9.5a3.5 3.5 0 0 1 3.5-3.5h13"/><path d="M7.5 21.5 3.5 18l4-3.5"/><path d="M20.5 12v2.5a3.5 3.5 0 0 1-3.5 3.5H4"/>'),
    repeatOne: svg('<path d="M16.5 2.5 20.5 6l-4 3.5"/><path d="M3.5 12V9.5a3.5 3.5 0 0 1 3.5-3.5h13"/><path d="M7.5 21.5 3.5 18l4-3.5"/><path d="M20.5 12v2.5a3.5 3.5 0 0 1-3.5 3.5H4"/><path d="M11 10.5h1.6v4.2" stroke-width="1.6"/>'),
    list: svg('<path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20"/><circle cx="4.6" cy="6.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="4.6" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="4.6" cy="17.5" r="1.3" fill="currentColor" stroke="none"/>'),
    chevDown: svg('<path d="M6 9.5 12 15.5 18 9.5"/>'),
    chevR: svg('<path d="M8.5 5.5 15 12 8.5 18.5"/>'),
    expand: svg('<path d="M14.5 3.5H20.5V9.5"/><path d="M9.5 20.5H3.5V14.5"/><path d="M20.5 3.5 14 10"/><path d="M3.5 20.5 10 14"/>'),
    folder: svg('<path d="M3 7.5A2 2 0 0 1 5 5.5h3.6l1.8 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    refresh: svg('<path d="M20.5 12a8.5 8.5 0 1 1-2.9-6.4"/><path d="M20.5 3.5v5.2h-5.2"/>'),
    search: svg('<circle cx="11" cy="11" r="6.6"/><path d="M20 20l-3.6-3.6"/>'),
    vol: svg('<path d="M4 9.5v5h2.8L11.5 18V6L6.8 9.5z"/><path d="M15.4 9a4.4 4.4 0 0 1 0 6"/><path d="M18.2 6.4a8.2 8.2 0 0 1 0 11.2"/>'),
    mute: svg('<path d="M4 9.5v5h2.8L11.5 18V6L6.8 9.5z"/><path d="M15.6 9.6l5 4.8M20.6 9.6l-5 4.8"/>'),
    close: svg('<path d="M6 6.5 17.5 18M18 6.5 6.5 18"/>'),
    disc: svg('<circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="2.4"/>'),
    note: svg('<path d="M8.5 17.5V6l8-1.8v11"/><circle cx="6" cy="18" r="2.6"/><circle cx="14" cy="16" r="2.6"/>')
  };

  /* ───────────────────────────── 基础工具 ───────────────────────────── */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const AUDIO_EXT = new Set(['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma', 'ape', 'aif', 'aiff', 'wv', 'mid', 'midi']);

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function mediaUrl(p) {
    let u = String(p || '').replace(/\\/g, '/');
    if (!u.startsWith('/')) u = '/' + u;
    return 'album-media://media' + encodeURI(u).replace(/#/g, '%23').replace(/\?/g, '%3F');
  }

  function extOf(p) {
    const m = String(p || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    return m + ':' + String(s % 60).padStart(2, '0');
  }

  /* ───────────────────────────── 状态 ───────────────────────────── */

  const S = {
    tracks: [],
    index: -1,
    cur: null,
    playing: false,
    shuffle: false,
    repeat: 'all',        // all | one | off
    volume: 0.8,
    muted: false,
    root: '',
    lastPath: '',
    search: '',
    scanning: false,
    lrcW: 0,
    sheetOpen: false,
    collapsed: false,
    pick: null,
    fullOpen: false,
    lyric: { lines: [], plain: true, active: -1 },
    lyricNodes: { full: [], side: [] }
  };

  const audio = new Audio();
  audio.preload = 'metadata';

  /* 其他媒体（视频/实况/卡片音频）抢占时，临时让出全局音乐 */
  let extFocus = 0;
  let extWasPlaying = false;

  let refs = {};

  /* ───────────────────────────── 界面骨架 ───────────────────────────── */

  function build() {
    const root = document.createElement('div');
    root.className = 'mu-root';
    root.id = 'muRoot';
    root.innerHTML = `
      <button class="mu-launcher" id="muLauncher" title="打开音乐播放器">${I.music}<span>音乐</span></button>

      <div class="mu-bar" id="muBar">
        <div class="mu-bar-prog" id="muBarProg"><i></i></div>
        <button class="mu-bar-art" id="muBarArt" title="全屏播放"></button>
        <div class="mu-bar-meta" id="muBarMeta">
          <div class="mu-bar-title" id="muBarTitle">未在播放</div>
          <div class="mu-bar-sub" id="muBarSub">点击右侧按钮打开音乐库</div>
        </div>
        <div class="mu-bar-time" id="muBarTime">0:00 / 0:00</div>
        <div class="mu-bar-ctl">
          <button class="mu-btn" id="muBarPrev" title="上一首">${I.prev}</button>
          <button class="mu-btn primary" id="muBarPlay" title="播放 / 暂停">${I.play}</button>
          <button class="mu-btn" id="muBarNext" title="下一首">${I.next}</button>
        </div>
        <button class="mu-btn" id="muBarList" title="音乐库">${I.list}</button>
        <button class="mu-btn mu-bar-hide" id="muBarHide" title="收起播放器">${I.chevR}</button>
      </div>

      <button class="mu-orb" id="muOrb" hidden title="展开播放器">
        <span class="mu-orb-art" id="muOrbArt"></span>
        <span class="mu-orb-ring"></span>
        <span class="mu-orb-ico" id="muOrbIco">${I.expand}</span>
      </button>

      <div class="mu-scrim" id="muScrim" hidden></div>

      <section class="mu-sheet" id="muSheet" hidden>
        <div class="mu-sheet-grip" id="muGrip" title="上滑打开全屏"></div>
        <div class="mu-sheet-head">
          <div>
            <div class="mu-sheet-title">音乐库</div>
            <div class="mu-sheet-count" id="muCount">尚未扫描</div>
          </div>
          <div class="mu-grow"></div>
          <label class="mu-search">${I.search}<input id="muSearch" placeholder="搜索歌曲、歌手、专辑" spellcheck="false"></label>
          <button class="mu-btn" id="muPickFolder" title="选择音乐文件夹">${I.folder}</button>
          <button class="mu-btn" id="muRescan" title="重新扫描">${I.refresh}</button>
          <button class="mu-btn" id="muSheetClose" title="收起">${I.chevDown}</button>
        </div>
        <div class="mu-sheet-body">
          <div class="mu-list" id="muListBox"></div>
          <aside class="mu-side">
            <div class="mu-side-art" id="muSideArt" title="全屏播放"></div>
            <div class="mu-side-meta">
              <div class="mu-side-t" id="muSideT">未在播放</div>
              <div class="mu-side-a" id="muSideA">选一首本地音乐开始</div>
            </div>
            <div class="mu-side-lyr" id="muSideLyr"><div class="mu-lrc-scroll" id="muSideScroll"></div></div>
            <div class="mu-fs-ctl" style="grid-template-columns:auto 1fr">
              <div class="mu-ctl-mid" style="justify-content:flex-start">
                <button class="mu-btn" id="muSidePrev" title="上一首">${I.prev}</button>
                <button class="mu-btn primary" id="muSidePlay" title="播放 / 暂停">${I.play}</button>
                <button class="mu-btn" id="muSideNext" title="下一首">${I.next}</button>
              </div>
              <div class="mu-ctl-right">
                <button class="mu-btn" id="muSideFull" title="全屏播放器">${I.expand}</button>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <div class="mu-full" id="muFull" hidden>
        <div class="mu-fs-cover" id="muFsCover"></div>
        <div class="mu-fs-poster none" id="muFsPoster" aria-hidden="true">
          <div class="mu-fs-poster-art" id="muFsPosterArt"></div>
          <span class="mu-fs-poster-ring"></span>
        </div>
        <div class="mu-fs-aurora" aria-hidden="true"><i></i><i></i><i></i></div>

        <header class="mu-fs-top" id="muFsTop">
          <button class="mu-btn" id="muFsClose" title="收起">${I.chevDown}</button>
          <div class="mu-fs-id">
            <b id="muFsTitle">未在播放</b>
            <span id="muFsSub"></span>
          </div>
          <button class="mu-btn" id="muFsQueue" title="播放队列">${I.list}</button>
        </header>

        <div class="mu-fs-stage" id="muFsStage">
          <div class="mu-fs-echo" id="muFsEcho" aria-hidden="true"></div>
          <div class="mu-fs-ghost" id="muFsGhost"><i></i><i></i><i></i></div>
          <div class="mu-fs-lyr" id="muFsLyr">
            <div class="mu-fs-line" data-d="-2" id="muFsA"></div>
            <div class="mu-fs-line" data-d="-1" id="muFsPrev"></div>
            <div class="mu-fs-line" data-d="0" id="muFsCur">
              <span class="base" id="muFsBase"></span>
              <span class="fill" id="muFsFill" aria-hidden="true"></span>
            </div>
            <div class="mu-fs-line tr" id="muFsTr"></div>
            <div class="mu-fs-line" data-d="1" id="muFsNext"></div>
            <div class="mu-fs-line" data-d="2" id="muFsB"></div>
          </div>
        </div>

        <footer class="mu-fs-dock" id="muFsDock">
          <div class="mu-dock-top">
            <div class="mu-dock-art" id="muFsArt"></div>
            <div class="mu-dock-meta">
              <b id="muDockT">未在播放</b>
              <span id="muDockA"></span>
            </div>
            <div class="mu-dock-ctl">
              <div class="mu-vol">
                <button class="mu-btn" id="muMute" title="静音">${I.vol}</button>
                <div class="mu-vol-track" id="muVol"><div class="mu-vol-line"><div class="mu-vol-fill" id="muVolFill"></div></div></div>
              </div>
              <div class="mu-dock-btns">
                <button class="mu-btn" id="muShuffle" title="随机播放">${I.shuffle}</button>
                <button class="mu-btn" id="muFPrev" title="上一首">${I.prev}</button>
                <button class="mu-btn primary" id="muFPlay" title="播放 / 暂停">${I.play}</button>
                <button class="mu-btn" id="muFNext" title="下一首">${I.next}</button>
                <button class="mu-btn" id="muRepeat" title="循环模式">${I.repeat}</button>
              </div>
            </div>
          </div>
          <div class="mu-prog-wrap">
            <div class="mu-time" id="muCurTime">0:00</div>
            <div class="mu-prog" id="muProg">
              <div class="mu-prog-line"><div class="mu-prog-fill" id="muProgFill"></div><div class="mu-prog-knob" id="muProgKnob"></div></div>
            </div>
            <div class="mu-time right" id="muDurTime">0:00</div>
          </div>
        </footer>
        <div class="mu-queue" id="muQueue">
          <div class="mu-queue-head">
            <div class="mu-sheet-title">播放队列</div>
            <span class="mu-sheet-count" id="muQueueCount"></span>
            <button class="mu-btn" id="muQueueClose" title="收起队列">${I.close}</button>
          </div>
          <div class="mu-queue-list" id="muQueueList"></div>
        </div>
      </div>
    `;
    document.body.appendChild(root);
    audio.id = 'muAudio';
    root.appendChild(audio);

    refs = {
      root,
      launcher: $('#muLauncher', root),
      bar: $('#muBar', root),
      barArt: $('#muBarArt', root),
      barMeta: $('#muBarMeta', root),
      barTitle: $('#muBarTitle', root),
      barSub: $('#muBarSub', root),
      barTime: $('#muBarTime', root),
      barPrev: $('#muBarPrev', root),
      barPlay: $('#muBarPlay', root),
      barNext: $('#muBarNext', root),
      barList: $('#muBarList', root),
      barHide: $('#muBarHide', root),
      orb: $('#muOrb', root),
      orbArt: $('#muOrbArt', root),
      orbIco: $('#muOrbIco', root),
      barProg: $('#muBarProg', root),
      barProgFill: $('#muBarProg i', root),
      scrim: $('#muScrim', root),
      sheet: $('#muSheet', root),
      grip: $('#muGrip', root),
      count: $('#muCount', root),
      search: $('#muSearch', root),
      pick: $('#muPickFolder', root),
      rescan: $('#muRescan', root),
      sheetClose: $('#muSheetClose', root),
      listBox: $('#muListBox', root),
      sideArt: $('#muSideArt', root),
      sideT: $('#muSideT', root),
      sideA: $('#muSideA', root),
      sideLyr: $('#muSideLyr', root),
      sideScroll: $('#muSideScroll', root),
      sidePrev: $('#muSidePrev', root),
      sidePlay: $('#muSidePlay', root),
      sideNext: $('#muSideNext', root),
      sideFull: $('#muSideFull', root),
      full: $('#muFull', root),
      fsCover: $('#muFsCover', root),
      fsPoster: $('#muFsPoster', root),
      fsPosterArt: $('#muFsPosterArt', root),
      fsEcho: $('#muFsEcho', root),
      fsClose: $('#muFsClose', root),
      fsQueue: $('#muFsQueue', root),
      fsTop: $('#muFsTop', root),
      fsStage: $('#muFsStage', root),
      fsLyr: $('#muFsLyr', root),
      fsGhost: $('#muFsGhost', root),
      fsA: $('#muFsA', root),
      fsB: $('#muFsB', root),
      fsArt: $('#muFsArt', root),
      fsTitle: $('#muFsTitle', root),
      fsSub: $('#muFsSub', root),
      fsPrev: $('#muFsPrev', root),
      fsCur: $('#muFsCur', root),
      fsBase: $('#muFsBase', root),
      fsFill: $('#muFsFill', root),
      fsTr: $('#muFsTr', root),
      fsNext: $('#muFsNext', root),
      fsDock: $('#muFsDock', root),
      dockT: $('#muDockT', root),
      dockA: $('#muDockA', root),
      curTime: $('#muCurTime', root),
      durTime: $('#muDurTime', root),
      prog: $('#muProg', root),
      progFill: $('#muProgFill', root),
      progKnob: $('#muProgKnob', root),
      vol: $('#muVol', root),
      volFill: $('#muVolFill', root),
      mute: $('#muMute', root),
      shuffle: $('#muShuffle', root),
      fPrev: $('#muFPrev', root),
      fPlay: $('#muFPlay', root),
      fNext: $('#muFNext', root),
      repeat: $('#muRepeat', root),
      queue: $('#muQueue', root),
      queueList: $('#muQueueList', root),
      queueCount: $('#muQueueCount', root),
      queueClose: $('#muQueueClose', root)
    };
  }

  /* ───────────────────────────── 提示 ───────────────────────────── */

  let toastTimer = 0;
  function toast(msg) {
    let t = $('#muToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'muToast';
      t.className = 'mu-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  /* ───────────────────────────── 歌词 ───────────────────────────── */

  const LRC_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  /* 歌词源（LRCLIB 等）经常返回繁体，统一转成简体，避免看起来像识别错歌 */
  const T2S_RAW = '㑯㑔㑳㑇㑶㐹㒺罔㓂寇㓨刾㕁却㕑厨㕘参㕥以㘚㘎㘭坳㜄㚯㜏㛣㝛宿㝠冥㠀岛㠏㟆㠯以㠶帆㡌帽㢘廉㤙恩㥦惬㥮㤘㨗捷㨪晃㨿据㩗携㩜㨫㩦携㩳㧐㩵擜㪚散㪟敦㬉暖㬪叠㯭橹㱃饮㳒法㴱深㼝碗㽞留㿜瘪䁻䀥䃮鿎䈰筲䊀糊䊷䌶䋙䌺䋚䌻䋹䌿䋻䌾䍦䍠䎱䎬䗬蜂䘏恤䘑脉䘚卒䙡䙌䛐词䛡话䜀䜧䝔獾䝼䞍䠀蹚䠶射䥇䦂䥑鿏䥥镰䥱䥾䦛䦶䦟䦷䬃飒䭾驮䯀䯅䰟魂䰾鲃䱷䲣䱽䲝䲁鳚䲘鳤䳘鹅䴉鹮䶊衄丟丢丣卯並并乗乘乹干乾干亁干亂乱亙亘亝斋亞亚亱夜亷廉亾亡佇伫佈布佔占併并來来侖仑侶侣侷局俁俣係系俔伣俠侠俥伡俬私俻备倀伥倆俩倈俫倉仓個个倐倏們们倖幸倣仿倫伦倲㑈倸睬偉伟偑㐽側侧偵侦偽伪傌㐷傑杰傖伧傘伞備备傚效傢家傭佣傯偬傳传傴伛債债傷伤傾倾僂偻僅仅僉佥僊仙働动僑侨僕仆僞伪僥侥僨偾僱雇價价儀仪儁俊儂侬億亿儈侩儉俭儌侥儎傤儐傧儔俦儕侪儘尽償偿優优儲储儷俪儸㑩儺傩儻傥儼俨兇凶兌兑兎兔兒儿兗兖兠兜內内兩两冄冉冊册冐冒冑胄冪幂冺泯凈净凍冻凜凛凢凡凱凯凴凭別别刦劫刧劫刪删刼劫剄刭則则剉锉剋克剎刹剏创剗刬剙创剛刚剝剥剮剐剳札剴剀創创剷铲剹戮劃划劄札劇剧劉刘劊刽劌刿劍剑劏㓥劑剂劒剑劚㔉効效勁劲勅敕勌倦動动務务勛勋勝胜勞劳勢势勦剿勩勚勱劢勳勋勵励勸劝勻匀匟炕匭匦匯汇匱匮匲奁匳奁區区協协卹恤卻却卽即厀膝厙厍厠厕厤历厭厌厰厂厲厉厴厣參参叄叁叢丛吒咤吚咿吳吴吶呐呂吕呌叫呪咒咊和咼呙員员哶咩唄呗唕唣唘启唚吣唸念啎忤問问啑喋啓启啗啖啞哑啟启啢唡啣衔喎㖞喚唤喪丧喫吃喬乔單单喲哟嗁啼嗆呛嗇啬嗊唝嗎吗嗚呜嗩唢嗶哔嘆叹嘍喽嘑呼嘓啯嘔呕嘖啧嘗尝嘜唛嘠嘎嘩哗嘮唠嘯啸嘰叽嘵哓嘷嗥嘸呒嘽啴噁恶噉啖噓嘘噚㖊噝咝噠哒噥哝噦哕噯嗳噲哙噴喷噸吨噹当嚀咛嚇吓嚌哜嚐尝嚕噜嚙啮嚥咽嚦呖嚨咙嚮向嚲亸嚳喾嚴严嚶嘤囀啭囁嗫囂嚣囅冁囈呓囉啰囌苏囑嘱囓啮囙因囪囱圅函圇囵國国圍围園园圓圆圖图團团坿附垜垛垻坝埡垭埰采執执堅坚堊垩堖垴堝埚堯尧報报場场塊块塋茔塏垲塒埘塗涂塚冢塟葬塢坞塤埙塲场塵尘塹堑墊垫墖塔墜坠墮堕墰坛墳坟墶垯墻墙墾垦壇坛壋垱壎埙壓压壘垒壙圹壚垆壜坛壞坏壟垄壠垅壢坜壩坝壪塆壯壮壺壶壻婿壼壸壽寿夘卯夠够夢梦夥伙夾夹奐奂奧奥奩奁奪夺奬奖奮奋奼姹妝妆妬妒妳你妷侄姉姊姍姗姙妊姦奸姪侄姸妍娛娱婁娄婣姻婦妇婬淫婭娅媍妇媧娲媯妫媰㛀媼媪媽妈媿愧嫋袅嫗妪嫰嫩嫵妩嫺娴嫻娴嫿婳嬀妫嬃媭嬈娆嬋婵嬌娇嬙嫱嬝袅嬡嫒嬤嬷嬪嫔嬭奶嬰婴嬸婶嬾懒孃娘孋㛤孌娈孫孙學学孼孽孿孪宂冗宮宫寀采寃冤寑寝寢寝實实寧宁審审寫写寬宽寳宝寵宠寶宝尅克將将專专尋寻對对導导尒尔尙尚尟鲜尠鲜尷尴屆届屍尸屓屃屛屏屜屉屢屡層层屨屦屬属屭屃岅坂岡冈峝峒峯峰峴岘島岛峽峡崍崃崑昆崗岗崙仑崢峥崬岽嵐岚嵗岁嵾㟥嶁嵝嶃崭嶄崭嶇岖嶔嵚嶗崂嶠峤嶢峣嶧峄嶨峃嶮崄嶸嵘嶺岭嶼屿嶽岳巋岿巒峦巔巅巖岩巰巯巵卮巹卺帀匝帋纸帥帅師师帬裙帳帐帶带幀帧幃帏幇帮幑徽幓㡎幗帼幘帻幙幕幚帮幟帜幣币幫帮幬帱幹干幾几庫库庻庶庽寓廁厕廂厢廄厩廈厦廎庼廐厩廕荫廚厨廝厮廟庙廠厂廡庑廢废廣广廩廪廬庐廳厅廵巡廹迫廻回弒弑弔吊弳弪張张強强彆别彈弹彌弥彎弯彔录彙汇彞彝彠彟彥彦彫雕彲彨彿佛徃往後后徑径從从徠徕徧遍復复徵征徹彻怱匆怳恍恆恒恠怪恡吝恥耻悅悦悞悮悤匆悵怅悶闷悽凄惏婪惡恶惥恿惱恼惲恽惷蠢惻恻愛爱愜惬愨悫愴怆愷恺愽博愾忾慄栗態态慍愠慘惨慙惭慚惭慟恸慣惯慤悫慪怄慫怂慮虑慳悭慴慑慶庆慺㥪慼戚慽戚慾欲憂忧憇憩憊惫憍㤭憐怜憑凭憒愦憖慭憚惮憤愤憫悯憮怃憲宪憶忆懇恳應应懌怿懍懔懞蒙懟怼懣懑懤㤽懧㤖懨恹懲惩懶懒懷怀懸悬懺忏懼惧懾慑戀恋戇戆戔戋戞戛戧戗戩戬戰战戱戯戲戏戶户戹厄扞捍抝拗拋抛拚拼挩捝挱挲挵弄挾挟捄救捨舍捫扪捱挨捲卷掃扫掄抡掆㧏掗挜掙挣掛挂採采掽碰揀拣揑捏揚扬換换揫揪揮挥揯搄揷插揹背搆构搇揿搉榷損损搖摇搗捣搤扼搥捶搨拓搯掏搵揾搶抢搾榨摃扛摑掴摜掼摟搂摯挚摳抠摶抟摺折摻掺撈捞撏挦撐撑撓挠撝㧑撟挢撡操撣掸撥拨撦扯撫抚撲扑撳揿撻挞撾挝撿捡擁拥擄掳擇择擊击擋挡擓㧟擔担擕携據据擠挤擣捣擥㧛擧举擬拟擯摈擰拧擱搁擲掷擴扩擷撷擺摆擻擞擼撸擽㧰擾扰攄摅攆撵攏拢攔拦攖撄攙搀攛撺攜携攝摄攢攒攣挛攤摊攩挡攪搅攬揽攷考敂叩敍叙敎教敓敚敗败敘叙敵敌數数敺驱斂敛斃毙斆敩斕斓斬斩斷断於于旂旗旣既旤祸旹时旾春昇升昬昏時时晉晋晝昼暈晕暉晖暘旸暢畅暫暂暱昵曄晔曆历曇昙曉晓曏向曖暧曠旷曡叠曨昽曬晒書书會会朞期朢望朧胧朮术朶朵東东杴锨枱台枴拐柵栅柺拐査查栁柳栞刊栢柏栰筏桒桑桮杯桺柳桿杆梔栀梘枧條条梟枭梲棁棄弃棊棋棖枨棗枣棟栋棡㭎棧栈棲栖棶梾椏桠椗碇椲㭏椶棕椷缄椾笺楊杨楓枫楥楦楨桢業业極极榘矩榦干榪杩榮荣榲榅榿桤構构槍枪槓杠槕桌槤梿槧椠槨椁槮椮槳桨槶椢槼椝樁桩樂乐樅枞樑梁樓楼標标樞枢樢㭤樣样樧榝樫㭴樳桪樸朴樹树樺桦樿椫橈桡橋桥橜橛機机橢椭橫横檁檩檉柽檔档檜桧檟槚檢检檣樯檮梼檯台檳槟檸柠檻槛櫃柜櫈凳櫓橹櫚榈櫛栉櫝椟櫞橼櫟栎櫥橱櫧槠櫨栌櫪枥櫫橥櫬榇櫱蘖櫳栊櫸榉櫻樱欄栏欅榉權权欏椤欒栾欖榄欝郁欞棂欵款欽钦歎叹歐欧歛敛歟欤歡欢歲岁歴历歷历歸归歿殁殀夭殘残殞殒殤殇殨㱮殫殚殭僵殮殓殯殡殰㱩殲歼殺杀殻壳殼壳毀毁毆殴毧绒毬球毿毵氂牦氈毡氊毡氌氇氣气氫氢氬氩氳氲氷冰氾泛汎泛汙污汚污決决沒没沖冲況况泝溯洩泄洶汹浹浃涇泾涖莅涗涚涼凉淒凄淚泪淛浙淥渌淨净淩凌淪沦淵渊淶涞淺浅渖沈渙涣減减渢沨渦涡測测渾浑湊凑湞浈湧涌湯汤湼涅溈沩準准溝沟溫温溮浉溳涢溼湿滄沧滅灭滌涤滎荥滙汇滛淫滬沪滯滞滲渗滷卤滸浒滻浐滾滚滿满漁渔漊溇漚沤漢汉漣涟漬渍漲涨漵溆漸渐漿浆潁颍潄漱潑泼潔洁潙沩潚㴋潛潜潤润潯浔潰溃潷滗潿涠澀涩澁涩澆浇澇涝澐沄澗涧澠渑澤泽澦滪澩泶澮浍澱淀澾㳠濁浊濃浓濄㳡濇涩濕湿濘泞濚溁濛蒙濜浕濟济濤涛濧㳔濫滥濰潍濱滨濶阔濺溅濼泺濾滤瀂澛瀅滢瀆渎瀇㲿瀉泻瀋沈瀏浏瀕濒瀘泸瀝沥瀟潇瀠潆瀦潴瀧泷瀨濑瀰弥瀲潋瀾澜灃沣灄滠灋法灑洒灕漓灘滩灝灏灠漤灡㳕灣湾灤滦灧滟灩滟災灾為为烏乌烖灾烴烃無无煉炼煑煮煒炜煗暖煙烟煢茕煥焕煩烦煬炀煱㶽熅煴熈熙熒荧熗炝熱热熲颎熾炽燁烨燄焰燈灯燉炖燒烧燙烫燜焖營营燦灿燬毁燭烛燴烩燶㶶燻熏燼烬燾焘爍烁爐炉爗烨爛烂爭争爲为爺爷爾尔牀床牆墙牋笺牎窗牐闸牓榜牕窗牘牍牠它牴抵牽牵犖荦犛牦犢犊犧牺狀状狥徇狹狭狽狈猂悍猙狰猨猿猶犹猻狲獁犸獃呆獄狱獅狮獎奖獘毙獧狷獨独獪狯獫猃獮狝獰狞獱㺍獲获獵猎獷犷獸兽獺獭獻献獼猕玀猡玅妙現现琖盏琱雕琺珐琿珲瑇玳瑋玮瑒玚瑣琐瑤瑶瑩莹瑪玛瑯琅瑲玱璉琏璡琎璢瑠璣玑璦瑷璫珰璯㻅環环璵玙璸瑸璽玺璿璇瓊琼瓏珑瓔璎瓚瓒甌瓯甎砖甕瓮甖罂甞尝產产産产甦苏甯宁畂亩畆亩畝亩畢毕畧略畫画畮亩異异畱留畵画當当疇畴疊叠疎疏疘肛疿痱痐蛔痙痉痠酸痲痳痺痹痾疴瘂痖瘉愈瘋疯瘍疡瘓痪瘖喑瘞瘗瘡疮瘧疟瘮瘆瘲疭瘺瘘瘻瘘療疗癄憔癅瘤癆痨癇痫癈废癉瘅癒愈癘疠癟瘪癡痴癢痒癤疖癥症癧疬癩癞癬癣癭瘿癮瘾癰痈癱瘫癲癫發发皁皂皐皋皚皑皜皓皰疱皷鼓皸皲皺皱盃杯盇盍盌碗盜盗盞盏盡尽監监盤盘盧卢盪荡眎视眞真眡视眥眦眾众睏困睜睁睞睐睠眷睪睾瞇眯瞖翳瞘眍瞜䁖瞞瞒瞭了瞶瞆瞼睑矁瞅矇蒙矓眬矙瞰矚瞩矯矫矽硅砲炮硃朱硜硁硤硖硨砗硯砚碕埼碩硕碪砧碭砀碸砜確确碼码碽䂵磑硙磚砖磟碌磠硵磣碜磧碛磯矶磽硗磾䃅礄硚礆硷礎础礙碍礦矿礪砺礫砾礬矾礱砻祕秘祘算祿禄禍祸禎祯禕祎禡祃禦御禪禅禮礼禰祢禱祷禿秃秈籼秊年秌秋秖只稅税稈秆稉粳稏䅉稜棱稟禀稬糯稭秸種种稱称稾稿穀谷穇䅟穌稣積积穎颖穠秾穡穑穢秽穤糯穨颓穩稳穫获穭穞穽阱窓窗窩窝窪洼窮穷窯窑窰窑窵窎窶窭窺窥窻窗竄窜竅窍竇窦竈灶竊窃竝并竢俟竪竖競竞筆笔筍笋筞策筧笕筩筒筯箸筴䇲箇个箋笺箏筝箒帚箠棰節节範范築筑篋箧篔筼篛箬篠筿篤笃篩筛篳筚簀箦簍篓簑蓑簒篡簞箪簡简簣篑簫箫簮簪簷檐簹筜簽签簾帘籃篮籌筹籐藤籔䉤籙箓籛篯籜箨籟籁籠笼籤签籩笾籪簖籬篱籮箩籲吁粃秕粧妆粵粤糉粽糝糁糞粪糧粮糰团糲粝糴籴糶粜糹纟糾纠紀纪紂纣約约紅红紆纡紇纥紈纨紉纫紋纹納纳紐纽紓纾純纯紕纰紖纼紗纱紘纮紙纸級级紛纷紜纭紝纴紡纺紥扎紬䌷紮扎細细紱绂紲绁紳绅紵纻紹绍紺绀紼绋紿绐絀绌終终絃弦組组絅䌹絆绊絎绗絏绁結结絕绝絛绦絝绔絞绞絡络絢绚給给絨绒絰绖統统絲丝絳绛絶绝絹绢綁绑綃绡綆绠綈绨綉绣綌绤綏绥綐䌼綑捆經经綜综綞缍綠绿綢绸綣绻綫线綬绶維维綯绹綰绾綱纲網网綳绷綴缀綵彩綸纶綹绺綺绮綻绽綽绰綾绫綿绵緄绲緇缁緊紧緋绯緐繁緑绿緒绪緓绬緔绱緗缃緘缄緙缂線线緜绵緝缉緞缎締缔緡缗緣缘緥褓緦缌編编緩缓緬缅緯纬緱缑緲缈練练緶缏緹缇緻致緼缊縈萦縉缙縊缢縋缒縐绉縑缣縕缊縗缞縛缚縝缜縞缟縟缛縣县縧绦縫缝縭缡縮缩縱纵縲缧縳䌸縴纤縵缦縶絷縷缕縹缥總总績绩繃绷繅缫繆缪繒缯織织繕缮繖伞繙翻繚缭繞绕繡绣繢缋繦襁繩绳繪绘繫系繭茧繮缰繯缳繰缲繳缴繸䍁繹绎繼继繽缤繾缱繿䍀纇颣纈缬纊纩續续纍累纏缠纓缨纔才纖纤纘缵纜缆缐线缽钵罃䓨罇樽罈坛罋瓮罌罂罎坛罰罚罵骂罷罢罸罚羅罗羆罴羈羁羋芈羗羌羢绒羣群羥羟羨羡義义羶膻翄翅習习翫玩翬翚翶翱翹翘翽翙耡锄耬耧耮耢聖圣聞闻聯联聰聪聲声聳耸聵聩聶聂職职聹聍聽听聾聋肅肃肎肯肐胳肧胚胷胸脃脆脅胁脇胁脈脉脗吻脛胫脣唇脩修脫脱脹胀腁胼腎肾腖胨腡脶腦脑腫肿腳脚腸肠膃腽膓肠膕腘膚肤膞䏝膠胶膩腻膽胆膾脍膿脓臈腊臉脸臋臀臍脐臏膑臕膘臘腊臙胭臚胪臝裸臟脏臠脔臢臜臥卧臨临臯皋臺台與与興兴舉举舊旧舖铺舘馆舩船艙舱艢樯艤舣艦舰艪橹艫舻艱艰艷艳芲花芻刍茘荔茲兹荊荆荳豆莊庄莖茎莢荚莧苋菫堇華华菴庵菸烟萇苌萊莱萬万萲萱萴荝萵莴葉叶葒荭葠参葤荮葦苇葯药葷荤蒐搜蒓莼蒔莳蒕蒀蒞莅蒼苍蓀荪蓆席蓋盖蓡参蓮莲蓯苁蓴莼蓽荜蔔卜蔕蒂蔘参蔞蒌蔣蒋蔥葱蔦茑蔭荫蕁荨蕆蒇蕎荞蕒荬蕓芸蕕莸蕘荛蕚萼蕢蒉蕩荡蕪芜蕭萧蕷蓣蕿萱薀蕰薈荟薊蓟薌芗薑姜薔蔷薘荙薟莶薦荐薩萨薳䓕薴苧薵䓓薹苔薺荠藍蓝藎荩藝艺藥药藪薮藭䓖藴蕴藶苈藹蔼藺蔺藼萱蘀萚蘄蕲蘆芦蘇苏蘊蕴蘋苹蘐萱蘓苏蘚藓蘞蔹蘢茏蘤花蘭兰蘺蓠蘿萝虆蔂處处虛虚虜虏號号虧亏虯虬蚘蛔蛕蛔蛺蛱蛻蜕蜆蚬蜋螂蜖蛔蜨蝶蝕蚀蝟猬蝦虾蝨虱蝯猿蝱虻蝸蜗螄蛳螎融螞蚂螡蚊螢萤螮䗖螻蝼螿螀蟁蚊蟄蛰蟇蟆蟈蝈蟎螨蟣虮蟬蝉蟯蛲蟲虫蟶蛏蟻蚁蠁蚃蠅蝇蠆虿蠍蝎蠏蟹蠐蛴蠑蝾蠒茧蠔蚝蠟蜡蠣蛎蠨蟏蠭蜂蠱蛊蠶蚕蠻蛮衂衄衆众衇脉衊蔑術术衕同衚胡衛卫衝冲衞卫衺邪袞衮袟帙袵衽裊袅裌袷裏里補补裝装裠裙裡里製制複复褌裈褘袆褭袅褲裤褳裢褸褛褻亵襃褒襇裥襉裥襍杂襏袯襖袄襝裣襠裆襤褴襪袜襬摆襯衬襲袭襴襕覇霸覈核覊羁見见覎觃規规覓觅覔觅視视覘觇覡觋覥觍覦觎覩睹親亲覬觊覯觏覲觐覷觑覺觉覽览覿觌觀观觝抵觴觞觶觯觸触訁讠訂订訃讣計计訊讯訌讧討讨訐讦訒讱訓训訕讪訖讫託托記记訛讹訝讶訟讼訢䜣訣诀訥讷訩讻訪访設设許许訴诉訶诃診诊註注証证詁诂詆诋詎讵詐诈詒诒詔诏評评詖诐詗诇詘诎詛诅詞词詠咏詡诩詢询詣诣試试詩诗詫诧詬诟詭诡詮诠詰诘話话該该詳详詵诜詶酬詼诙詿诖誄诔誅诛誆诓誇夸誌志認认誑诳誒诶誕诞誖悖誘诱誚诮語语誠诚誡诫誣诬誤误誥诰誦诵誨诲說说説说誰谁課课誶谇誹诽誼谊誾訚調调諂谄諄谆談谈諉诿請请諍诤諏诹諑诼諒谅論论諗谂諛谀諜谍諝谞諞谝諡谥諢诨諤谔諦谛諧谐諫谏諭谕諮咨諱讳諳谙諶谌諷讽諸诸諺谚諼谖諾诺謀谋謁谒謂谓謄誊謅诌謊谎謌歌謎谜謐谧謔谑謖谡謗谤謙谦謚谥講讲謝谢謠谣謡谣謨谟謫谪謬谬謭谫謳讴謹谨謾谩譁哗證证譌讹譎谲譏讥譔撰譖谮識识譙谯譚谭譜谱譟噪譫谵譭毁譯译議议譴谴護护譸诪譼䛓譽誉譾谫讀读讁谪讅谉變变讋詟讌䜩讎雠讐雠讒谗讓让讕谰讖谶讚赞讜谠讞谳讬托谘咨豈岂豎竖豐丰豓艳豔艳豬猪豶豮貍狸貓猫貙䝙貛獾貝贝貞贞貟贠負负財财貢贡貧贫貨货販贩貪贪貫贯責责貯贮貰贳貲赀貳贰貴贵貶贬買买貸贷貺贶費费貼贴貽贻貿贸賀贺賁贲賂赂賃赁賄贿賅赅資资賈贾賉恤賊贼賑赈賒赊賓宾賕赇賙赒賚赉賛赞賜赐賞赏賠赔賡赓賢贤賣卖賤贱賦赋賧赕質质賫赍賬账賭赌賰䞐賴赖賵赗賷赍賺赚賻赙購购賽赛賾赜贄贽贅赘贇赟贈赠贊赞贋赝贍赡贏赢贐赆贓赃贔赑贖赎贗赝贛赣贜赃赬赪趂趁趕赶趙赵趨趋趲趱跡迹跥跺踁胫踐践踫碰踰逾踴踊蹌跄蹏蹄蹕跸蹟迹蹠跖蹣蹒蹤踪蹧糟蹵蹴蹺跷躂跶躉趸躊踌躋跻躍跃躎䟢躑踯躒跞躓踬躕蹰躚跹躡蹑躥蹿躦躜躪躏躭耽躳躬躶裸軀躯車车軋轧軌轨軍军軑轪軒轩軔轫軛轭軟软軤轷軫轸軲轱軸轴軹轵軺轺軻轲軼轶軾轼較较輅辂輇辁輈辀載载輊轾輒辄輓挽輔辅輕轻輙辄輛辆輜辎輝辉輞辋輟辍輥辊輦辇輩辈輪轮輬辌輭软輯辑輳辏輸输輻辐輼辒輾辗輿舆轀辒轂毂轄辖轅辕轆辘轉转轍辙轎轿轔辚轟轰轡辔轢轹轤轳辠罪辢辣辤辞辦办辭辞辮辫辯辩農农辳农迴回迻移逈迥逕迳這这連连逥回逩奔逬迸週周進进遉侦遊游運运過过達达違违遙遥遜逊遞递遠远遡溯適适遯遁遲迟遶绕遷迁選选遺遗遼辽邁迈還还邇迩邊边邏逻邐逦郟郏郵邮鄆郓鄉乡鄒邹鄔邬鄖郧鄧邓鄭郑鄰邻鄲郸鄴邺鄶郐鄺邝酇酂酈郦酖鸩酧酬醃腌醆盏醕醇醖酝醜丑醞酝醟蒏醣糖醫医醬酱醯酰醱酦醻酬醼宴釀酿釁衅釃酾釅酽釋释釐厘釒钅釓钆釔钇釕钌釗钊釘钉釙钋針针釣钓釤钐釦扣釧钏釩钒釬焊釵钗釷钍釹钕釺钎釾䥺鈀钯鈁钫鈃钘鈄钭鈅钥鈈钚鈉钠鈍钝鈎钩鈐钤鈑钣鈒钑鈔钞鈕钮鈞钧鈡钟鈣钙鈥钬鈦钛鈧钪鈮铌鈰铈鈳钶鈴铃鈷钴鈸钹鈹铍鈺钰鈽钚鈾铀鈿钿鉀钾鉄铁鉅巨鉆钻鉈铊鉉铉鉋铇鉍铋鉑铂鉕钷鉗钳鉚铆鉛铅鉞钺鉢钵鉤钩鉦钲鉨鿭鉬钼鉭钽鉲锎鉳锫鉶铏鉸铰鉺铒鉻铬鉿铪銀银銃铳銅铜銍铚銑铣銓铨銖铢銘铭銚铫銛铦銜衔銠铑銣铷銥铱銦铟銨铵銩铥銪铕銫铯銬铐銱铞銲焊銳锐銷销銹锈銻锑銼锉鋁铝鋂镅鋃锒鋅锌鋇钡鋌铤鋏铗鋒锋鋙铻鋝锊鋟锓鋣铘鋤锄鋥锃鋦锔鋨锇鋩铓鋪铺鋭锐鋮铖鋯锆鋰锂鋱铽鋶锍鋸锯鋼钢錁锞錄录錆锖錇锫錈锩錏铔錐锥錒锕錕锟錘锤錙锱錚铮錛锛錟锬錠锭錡锜錢钱錦锦錨锚錩锠錫锡錮锢錯错録录錳锰錶表錸铼錼镎鍀锝鍁锨鍃锪鍅钫鍆钔鍇锴鍈锳鍊炼鍋锅鍍镀鍔锷鍘铡鍚钖鍛锻鍠锽鍤锸鍥锲鍩锘鍫锹鍬锹鍰锾鍳鉴鍵键鍶锶鍺锗鍼针鍾钟鎂镁鎄锿鎇镅鎊镑鎌镰鎔镕鎖锁鎗枪鎘镉鎚锤鎛镈鎝锝鎡镃鎢钨鎣蓥鎦镏鎧铠鎩铩鎪锼鎬镐鎭镇鎮镇鎰镒鎲镋鎳镍鎵镓鎶鿔鎸镌鎻锁鎿镎鏃镞鏇旋鏈链鏌镆鏍镙鏐镠鏑镝鏗铿鏘锵鏜镗鏝镘鏞镛鏟铲鏡镜鏢镖鏤镂鏨錾鏰镚鏵铧鏷镤鏹镪鏺䥽鏽锈鐃铙鐋铴鐐镣鐒铹鐓镦鐔镡鐘钟鐙镫鐝镢鐠镨鐥䦅鐦锎鐧锏鐨镄鐫镌鐮镰鐯䦃鐲镯鐳镭鐵铁鐶镮鐸铎鐺铛鐿镱鑀锿鑄铸鑈鿭鑊镬鑌镔鑑鉴鑒鉴鑔镲鑕锧鑚钻鑛矿鑞镴鑠铄鑣镳鑤刨鑥镥鑭镧鑰钥鑱镵鑲镶鑵罐鑷镊鑹镩鑼锣鑽钻鑾銮鑿凿钁镢钂镋钜巨锺钟镟旋長长門门閂闩閃闪閆闫閈闬閉闭開开閌闶閎闳閏闰閑闲閒闲間间閔闵閘闸閙闹閡阂閣阁閤合閥阀閧哄閨闺閩闽閫阃閬阆閭闾閱阅閲阅閶阊閹阉閻阎閼阏閽阍閾阈閿阌闃阒闆板闇暗闈闱闊阔闋阕闌阑闍阇闐阗闒阘闓闿闔阖闕阙闖闯闚窥關关闞阚闠阓闡阐闢辟闤阛闥闼阨厄阬坑陗峭陘陉陜陕陝陕陞升陣阵陰阴陳陈陸陆陻堙陽阳陿狭隂阴隄堤隉陧隊队階阶隕陨隖坞際际隣邻隨随險险隯陦隱隐隴陇隷隶隸隶隻只雋隽雖虽雙双雛雏雜杂雞鸡離离難难雲云電电霑沾霢霡霧雾霽霁靂雳靄霭靆叇靈灵靉叆靚靓靜静靝靔靦腼靨靥靭韧靱韧鞀鼗鞏巩鞝绱鞦秋鞵鞋鞽鞒韁缰韃鞑韆千韈袜韉鞯韋韦韌韧韍韨韓韩韙韪韜韬韝鞲韞韫韤袜韮韭韻韵響响頁页頂顶頃顷項项順顺頇顸須须頊顼頌颂頎颀頏颃預预頑顽頒颁頓顿頗颇領领頜颌頟额頡颉頤颐頦颏頭头頮颒頰颊頲颋頴颕頷颔頸颈頹颓頻频頼赖頽颓顆颗顇悴顋腮題题額额顎颚顏颜顒颙顓颛顔颜願愿顙颡顛颠類类顢颟顥颢顦憔顧顾顫颤顬颥顯显顰颦顱颅顳颞顴颧風风颭飐颮飑颯飒颱台颳刮颶飓颸飔颺飏颻飖颼飕飀飗飃飘飄飘飆飙飈飚飛飞飜翻飠饣飢饥飣饤飤饲飥饦飩饨飪饪飫饫飭饬飯饭飱飧飲饮飴饴飼饲飽饱飾饰飿饳餁饪餃饺餄饸餅饼餈糍餉饷養养餌饵餎饹餏饻餑饽餒馁餓饿餕馂餖饾餘余餚肴餛馄餜馃餞饯餡馅館馆餬糊餱糇餳饧餵喂餶馉餷馇餹糖餺馎餻糕餼饩餽馈餾馏餿馊饁馌饃馍饅馒饈馐饉馑饊馓饋馈饌馔饍膳饑饥饒饶饗飨饜餍饝馍饞馋饢馕馀余馬马馭驭馮冯馱驮馳驰馴驯馹驲駁驳駈驱駐驻駑驽駒驹駔驵駕驾駘骀駙驸駛驶駝驼駟驷駡骂駢骈駭骇駰骃駱骆駸骎駿骏騁骋騂骍騅骓騌骔騍骒騎骑騏骐騐验騖骛騙骗騣鬃騤骙騧䯄騫骞騭骘騮骝騰腾騶驺騷骚騸骟騾骡驀蓦驁骜驂骖驃骠驄骢驅驱驊骅驌骕驍骁驏骣驕骄驗验驘骡驚惊驛驿驟骤驢驴驤骧驥骥驦骦驪骊驫骉骯肮骽腿骾鲠髈膀髏髅髒脏體体髕髌髖髋髥髯髮发鬀剃鬆松鬉鬃鬍胡鬚须鬢鬓鬥斗鬦斗鬧闹鬨哄鬩阋鬪斗鬮阄鬰郁鬱郁鬹鬶魎魉魘魇魚鱼魛鱽魢鱾魨鲀魯鲁魴鲂魷鱿魺鲄鮁鲅鮃鲆鮊鲌鮋鲉鮍鲏鮎鲇鮐鲐鮑鲍鮒鲋鮓鲊鮚鲒鮜鲘鮝鲞鮞鲕鮣䲟鮦鲖鮪鲔鮫鲛鮭鲑鮮鲜鮳鲓鮶鲪鮺鲝鯀鲧鯁鲠鯇鲩鯉鲤鯊鲨鯒鲬鯔鲻鯕鲯鯖鲭鯗鲞鯛鲷鯝鲴鯡鲱鯢鲵鯤鲲鯧鲳鯨鲸鯪鲮鯫鲰鯰鲶鯴鲺鯷鳀鯽鲫鯿鳊鰁鳈鰂鲗鰃鳂鰆䲠鰈鲽鰉鳇鰌䲡鰍鳅鰏鲾鰐鳄鰒鳆鰓鳃鰛鳁鰜鳒鰟鳑鰠鳋鰣鲥鰥鳏鰧䲢鰨鳎鰩鳐鰭鳍鰮鳁鰱鲢鰲鳌鰳鳓鰵鳘鰷鲦鰹鲣鰺鲹鰻鳗鰼鳛鰾鳔鱂鳉鱅鳙鱈鳕鱉鳖鱒鳟鱔鳝鱖鳜鱗鳞鱘鲟鱝鲼鱟鲎鱠鲙鱣鳣鱤鳡鱧鳢鱨鲿鱭鲚鱯鳠鱷鳄鱸鲈鱺鲡鳥鸟鳧凫鳩鸠鳬凫鳲鸤鳳凤鳴鸣鳶鸢鳾䴓鴆鸩鴇鸨鴈雁鴉鸦鴒鸰鴕鸵鴛鸳鴝鸲鴞鸮鴟鸱鴣鸪鴦鸯鴨鸭鴯鸸鴰鸹鴴鸻鴷䴕鴻鸿鴿鸽鵁䴔鵂鸺鵃鸼鵐鹀鵑鹃鵒鹆鵓鹁鵜鹈鵝鹅鵞鹅鵠鹄鵡鹉鵪鹌鵬鹏鵮鹐鵯鹎鵰雕鵲鹊鵶鸦鵷鹓鵾鹍鶄䴖鶇鸫鶉鹑鶊鹒鶓鹋鶖鹙鶘鹕鶚鹗鶡鹖鶥鹛鶩鹜鶪䴗鶬鸧鶯莺鶲鹟鶴鹤鶹鹠鶺鹡鶻鹘鶼鹣鶿鹚鷀鹚鷁鹢鷂鹞鷄鸡鷈䴘鷉䴘鷊鹝鷓鹧鷖鹥鷗鸥鷙鸷鷚鹨鷥鸶鷦鹪鷫鹔鷯鹩鷰燕鷲鹫鷳鹇鷴鹇鷸鹬鷹鹰鷺鹭鷽鸴鸂㶉鸇鹯鸊䴙鸌鹱鸎莺鸏鹲鸕鸬鸘鹴鸚鹦鸛鹳鸝鹂鸞鸾鹵卤鹹咸鹺鹾鹻碱鹼碱鹽盐麗丽麥麦麩麸麪面麫面麯曲麴曲麵面麹曲麺面麼么麽么黃黄黌黉點点黨党黲黪黴霉黶黡黷黩黽黾黿鼋鼂鼌鼃蛙鼇鳌鼈鳖鼉鼍鼕冬鼴鼹齊齐齋斋齎赍齏齑齒齿齔龀齕龁齗龂齙龅齜龇齟龃齠龆齡龄齣出齦龈齧啮齪龊齬龉齲龋齶腭齷龌龍龙龎厐龐庞龑䶮龔龚龕龛龜龟鿁䜤鿐䲤鿓鿒';
  const T2S = (() => {
    const m = new Map();
    for (let i = 0; i + 1 < T2S_RAW.length; i += 2) m.set(T2S_RAW[i], T2S_RAW[i + 1]);
    return m;
  })();
  const toSimp = (text) => String(text || '')
    .replace(/[\u3400-\u9fff]/g, (ch) => T2S.get(ch) || ch)
    /* 单字表无法判断语境，补给歌词里最常见的几个词 */
    .replace(/随著/g, '随着').replace(/带著/g, '带着').replace(/跟著/g, '跟着')
    .replace(/执著/g, '执着').replace(/小時侯|小时侯/g, '小时候');

  function parseLrc(text) {
    let src = toSimp(String(text || '')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const out = { plain: true, lines: [] };
    if (!/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(src)) {
      const lines = src.split('\n').map((t) => t.trim()).filter(Boolean).map((t) => ({ t: null, text: t }));
      out.lines = lines;
      out.plain = true;
      return out;
    }
    let offset = 0;
    const off = /\[offset:\s*([+-]?\d+)\]/i.exec(src);
    if (off) offset = Number(off[1]) / 1000;
    const rows = [];
    for (const raw of src.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      LRC_TAG.lastIndex = 0;
      const stamps = [];
      let m;
      while ((m = LRC_TAG.exec(line))) {
        const frac = m[3] || '';
        const ms = frac ? Number(frac) / (frac.length === 3 ? 1000 : frac.length === 2 ? 100 : 10) : 0;
        stamps.push(Number(m[1]) * 60 + Number(m[2]) + ms);
      }
      if (!stamps.length) continue;
      const body = line.replace(/\[[^\]]*\]/g, '').trim();
      for (const t of stamps) rows.push({ t: t + offset, text: body });
    }
    rows.sort((a, b) => a.t - b.t);
    /* 同一时间戳的第二行当作翻译 */
    const merged = [];
    for (const r of rows) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last.t - r.t) < 0.03 && r.text) {
        if (!last.tr && r.text !== last.text) last.tr = r.text;
        continue;
      }
      merged.push({ t: r.t, text: r.text, tr: '' });
    }
    out.lines = merged.filter((x) => x.text || x.tr);
    out.plain = false;
    return out;
  }

  function lyricLineHtml(l) {
    return esc(l.text || '') + (l.tr ? '<span class="mu-lrc-tr">' + esc(l.tr) + '</span>' : '');
  }

  const fsShown = { prev: null, cur: null, tr: null, next: null };

  function setFsText(node, text, idx) {
    const t = text || '';
    if (node.textContent !== t) node.textContent = t;
    if (idx == null) {
      delete node.dataset.i;
    } else {
      node.dataset.i = String(idx);
    }
  }

  /* 幽灵大字：从当前句里挑两个字放大到半屏，位置按行号确定性摆放（换行才动，不逐帧算） */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* 三个固定槽位：左、右、左下，字只往边上放，别糊在歌词底下 */
  const GHOST_SLOTS = [[-10, -2, 2, 12], [74, 86, 38, 50], [4, 16, 26, 36]];

  function paintGhosts(text) {
    const nodes = refs.fsGhost.children;
    if (!text) {
      for (const n of nodes) n.textContent = '';
      return;
    }
    const chars = Array.from(text.replace(/\s+/g, ''));
    for (let k = 0; k < nodes.length; k++) {
      const rnd = mulberry32((S.lyric.active + 7) * 2654435761 + k * 97);
      const pick = () => chars[Math.floor(rnd() * chars.length)] || '';
      const n = nodes[k];
      n.textContent = pick();
      const s = GHOST_SLOTS[k % GHOST_SLOTS.length];
      const x = s[0] + rnd() * (s[1] - s[0]);
      const y = s[2] + rnd() * (s[3] - s[2]);
      const rot = -18 + rnd() * 36;
      const sc = .78 + rnd() * .5;
      n.style.transform = 'translate(' + x.toFixed(1) + 'vw,' + y.toFixed(1) + 'vh) rotate(' + rot.toFixed(1) + 'deg) scale(' + sc.toFixed(2) + ')';
    }
  }

  /* 当前句拆成单字：逐字点亮，跨过哪个字哪个字发光（做法同 Folia，没有硬切的裁剪边） */
  function setChars(text) {
    S.chars = Array.from(text || '');
    S.litCount = 0;
    refs.fsBase.textContent = '';
    const frag = document.createDocumentFragment();
    for (const ch of S.chars) {
      const s = document.createElement('span');
      s.className = 'ch';
      s.textContent = ch;
      frag.appendChild(s);
    }
    refs.fsBase.appendChild(frag);
    refs.fsFill.textContent = '';
  }

  function paintLit() {
    const nodes = refs.fsBase.children;
    const n = Math.min(S.litCount, nodes.length);
    for (let i = 0; i < nodes.length; i++) {
      const on = i < n;
      if (nodes[i].classList.contains('on') !== on) nodes[i].classList.toggle('on', on);
    }
  }

  /* 全屏焦点行：上两句 / 上一句 / 当前句（逐字点亮）/ 翻译 / 下一句 / 下两句 */
  function paintFsFocus(idx) {
    if (S.pick != null) idx = S.pick;
    const L = S.lyric.lines;
    const at = (i) => (i >= 0 && i < L.length ? L[i] : null);
    const line = idx >= 0 ? at(idx) : null;
    const prev = idx > 0 ? at(idx - 1) : null;
    const next = idx >= 0 ? at(idx + 1) : null;

    setFsText(refs.fsA, at(idx - 2) ? at(idx - 2).text : '', idx >= 2 ? idx - 2 : null);
    setFsText(refs.fsPrev, prev ? prev.text : '', prev ? idx - 1 : null);
    /* 前奏/间奏还没有歌词时，不要留一整屏空白：先用歌名占住舞台 */
    const idleText = S.cur ? (S.cur.title || '') : '选一首本地音乐开始';
    const frontText = line ? line.text : idleText;
    setChars(frontText);
    if (refs.fsEcho) refs.fsEcho.textContent = line ? line.text : (S.cur ? (S.cur.title || '') : '');
    setFsText(refs.fsTr, line ? line.tr : '', null);
    setFsText(refs.fsNext, next ? next.text : '', next ? idx + 1 : null);
    setFsText(refs.fsB, at(idx + 2) ? at(idx + 2).text : '', at(idx + 2) ? idx + 2 : null);
    refs.fsCur.classList.toggle('is-empty', !frontText);
    refs.fsCur.classList.toggle('intro', !line && !!S.cur);
    refs.fsTr.classList.toggle('is-empty', !line || !line.tr);
    refs.fsPrev.classList.toggle('is-empty', !prev);
    refs.fsNext.classList.toggle('is-empty', !next);
    refs.fsA.classList.toggle('is-empty', idx < 2);
    refs.fsB.classList.toggle('is-empty', !at(idx + 2));
    lastPaint.lrc = -1;
    paintGhosts(line ? line.text : (S.cur ? (S.cur.title || '') : ''));

    if (fsShown.cur === idx) return;
    fsShown.cur = idx;
    /* 换行时整块歌词往上顶一下，配合 CSS 过渡做出新一行上来的手感 */
    refs.fsLyr.classList.remove('swap');
    requestAnimationFrame(() => refs.fsLyr.classList.add('swap'));
  }

  function renderLyrics() {
    const L = S.lyric;
    const side = refs.sideScroll;
    side.innerHTML = '';
    S.lyricNodes = { side: [] };

    if (!L.lines.length) {
      S.lyric.active = -1;
      fsShown.cur = null;
      refs.fsPrev.textContent = '';
      setChars(S.cur ? '没有找到歌词' : '');
      if (refs.fsEcho) refs.fsEcho.textContent = '';
      refs.fsTr.textContent = '';
      refs.fsNext.textContent = S.cur ? '同名 .lrc 文件会被自动识别，也会联网搜索' : '';
      refs.fsA.textContent = '';
      refs.fsB.textContent = '';
      paintGhosts('');
      refs.fsA.classList.add('is-empty');
      refs.fsB.classList.add('is-empty');
      refs.fsCur.classList.remove('is-empty');
      refs.fsCur.classList.toggle('intro', !!S.cur);
      refs.fsLyr.classList.remove('is-empty');
      side.innerHTML = '<div class=mu-lrc-empty>暂无歌词</div>';
      return;
    }
    refs.fsLyr.classList.remove('is-empty');
    const frag = document.createDocumentFragment();
    L.lines.forEach((l, i) => {
      const b = document.createElement('div');
      b.className = 'mu-lrc-line';
      b.dataset.i = String(i);
      b.innerHTML = lyricLineHtml(l);
      frag.appendChild(b);
      S.lyricNodes.side.push(b);
    });
    side.appendChild(frag);
    S.lyric.active = -1;
    fsShown.cur = null;
    refs.sideScroll.style.transform = '';
    paintFsFocus(-1);
  }

  function centerOn(box, inner, node) {
    if (!box || !inner || !node) return;
    const y = node.offsetTop + node.offsetHeight / 2 - box.clientHeight / 2;
    inner.style.transform = 'translateY(' + (-Math.max(0, y)).toFixed(1) + 'px)';
  }

  function setActiveLine(idx) {
    const L = S.lyric;
    if (idx === L.active) return;
    L.active = idx;
    S.lyricNodes.side.forEach((n, i) => {
      const on = i === idx;
      const near = Math.abs(i - idx) === 1;
      if (n.classList.contains('on') !== on) n.classList.toggle('on', on);
      if (n.classList.contains('near') !== near) n.classList.toggle('near', near);
    });
    if (idx >= 0) centerOn(refs.sideLyr, refs.sideScroll, S.lyricNodes.side[idx]);
    if (S.fullOpen) paintFsFocus(idx);
    else fsShown.cur = null;
  }

  function seekToLine(i) {
    const l = S.lyric.lines[i];
    if (!l || l.t == null) return;
    if (audio.duration || S.cur) {
      audio.currentTime = Math.max(0, l.t);
      if (!S.playing) toggle();
    }
  }

  /* 歌词选择：滚轮 / 长按拖动实时预览，停手后再真正跳过去；
     单击只移动游标，双击才立即跳转 —— 不会一点就跳走 */
  let pickTimer = 0;
  function clampLine(i) {
    const n = S.lyric.lines.length;
    return Math.max(0, Math.min(n - 1, i));
  }
  function previewPick(i) {
    const L = S.lyric.lines;
    if (!L.length) return;
    S.pick = clampLine(i);
    paintFsFocus(S.pick);
    refs.full.classList.add('scrubbing');
  }
  function commitPick(delay) {
    clearTimeout(pickTimer);
    pickTimer = setTimeout(() => {
      pickTimer = 0;
      const target = S.pick;
      S.pick = null;
      refs.full.classList.remove('scrubbing');
      if (target != null) seekToLine(target);
    }, delay == null ? 280 : delay);
  }
  function pickLine(i, wait) {
    previewPick(i);
    commitPick(wait == null ? 420 : wait);
  }

  /* 滚轮/触控板：累计位移，每 26px 过一句；拖动：每 24px 过一句并实时跟手 */
  const WHEEL_STEP = 26;
  const DRAG_STEP = 24;
  const DRAG_MAX = 92;
  function bindScrub() {
    let wheelAcc = 0;
    refs.fsStage.addEventListener('wheel', (e) => {
      if (!S.fullOpen || refs.queue.classList.contains('show')) return;
      if (!S.lyric.lines.length) return;
      e.preventDefault();
      wheelAcc += e.deltaY;
      const step = Math.trunc(wheelAcc / WHEEL_STEP);
      if (!step) return;
      wheelAcc -= step * WHEEL_STEP;
      const base = S.pick != null ? S.pick : Math.max(0, S.lyric.active);
      previewPick(base + step);
      commitPick(300);
    }, { passive: false });

    let drag = null;
    refs.fsStage.addEventListener('pointerdown', (e) => {
      if (!S.fullOpen || e.button !== 0) return;
      if (e.target.closest('.mu-fs-top, .mu-fs-dock, .mu-queue')) return;
      if (!S.lyric.lines.length) return;
      drag = {
        id: e.pointerId,
        y: e.clientY,
        base: S.pick != null ? S.pick : Math.max(0, S.lyric.active),
        lastY: e.clientY,
        lastT: performance.now(),
        v: 0,
        moved: false
      };
      refs.full.classList.add('scrubbing');
      refs.fsLyr.style.transition = 'none';
      try { refs.fsStage.setPointerCapture(drag.id); } catch { /* 忽略 */ }
    });

    refs.fsStage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dy = e.clientY - drag.y;
      if (Math.abs(dy) > 3) drag.moved = true;
      const idx = clampLine(drag.base + Math.round(-dy / DRAG_STEP));
      if (idx !== S.pick) {
        S.pick = idx;
        paintFsFocus(idx);
      }
      const used = Math.round(dy / DRAG_STEP) * DRAG_STEP;
      const offset = Math.max(-DRAG_MAX, Math.min(DRAG_MAX, dy - used));
      refs.fsLyr.style.transform = 'translateY(' + offset.toFixed(1) + 'px)';
      const dt = Math.max(1, performance.now() - drag.lastT);
      drag.v = (e.clientY - drag.lastY) / dt;
      drag.lastY = e.clientY;
      drag.lastT = performance.now();
      e.preventDefault();
    });

    const release = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      refs.fsLyr.style.transform = '';
      refs.fsLyr.style.transition = '';
      if (d.moved) {
        const boost = Math.abs(d.v) > 0.3 ? Math.round(-d.v * 130 / DRAG_STEP) : 0;
        const target = clampLine((S.pick != null ? S.pick : d.base) + boost);
        S.pick = target;
        paintFsFocus(target);
        commitPick(190);
        S.scrubbed = true;
        setTimeout(() => { S.scrubbed = false; }, 80);
      } else {
        refs.full.classList.remove('scrubbing');
      }
    };
    refs.fsStage.addEventListener('pointerup', release);
    refs.fsStage.addEventListener('pointercancel', release);
  }

  document.addEventListener('click', (e) => {
    if (S.scrubbed) return; /* 拖动松手后的合成 click 不算选行 */
    const node = e.target.closest && e.target.closest('.mu-fs-line[data-i]');
    if (!node || !node.closest('#muFull')) return;
    const i = Number(node.dataset.i);
    /* 已经选中的那一行，再点一下才跳过去 */
    if (S.pick != null && i === S.pick) {
      clearTimeout(pickTimer);
      S.pick = null;
      refs.full.classList.remove('scrubbing');
      seekToLine(i);
      return;
    }
    pickLine(i, 520);
  });

  document.addEventListener('dblclick', (e) => {
    const node = e.target.closest && e.target.closest('.mu-fs-line[data-i]');
    if (!node || !node.closest('#muFull')) return;
    clearTimeout(pickTimer);
    S.pick = null;
    refs.full.classList.remove('scrubbing');
    seekToLine(Number(node.dataset.i));
  });

  /* ───────────────────────────── 播放控制 ───────────────────────────── */

  function audioDuration() {
    const d = audio.duration;
    if (Number.isFinite(d) && d > 0) return d;
    return (S.cur && S.cur.duration) || 0;
  }

  /* 每帧只写真正变了的属性：进度按 0.1% 粒度、文本按秒比较，避免无谓的样式重算 */
  const lastPaint = { pct: -1, ring: -1, ct: '', dt: '', bar: '', lrc: -1 };

  function tick() {
    const d = audioDuration();
    const t = Math.min(audio.currentTime || 0, d || 0);
    const ratio = d > 0 ? t / d : 0;

    const pct = Math.round(ratio * 1000) / 10;
    if (pct !== lastPaint.pct) {
      lastPaint.pct = pct;
      const w = pct + '%';
      refs.progFill.style.width = w;
      refs.progKnob.style.left = w;
      refs.barProgFill.style.width = w;
    }
    const ct = fmtTime(t);
    if (ct !== lastPaint.ct) { lastPaint.ct = ct; refs.curTime.textContent = ct; }
    const dt = fmtTime(d);
    if (dt !== lastPaint.dt) { lastPaint.dt = dt; refs.durTime.textContent = dt; }
    const bar = ct + ' / ' + dt;
    if (bar !== lastPaint.bar) { lastPaint.bar = bar; refs.barTime.textContent = bar; }

    if (!S.lyric.plain && S.lyric.lines.length) {
      let lo = 0;
      let hi = S.lyric.lines.length - 1;
      let idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (S.lyric.lines[mid].t <= t + 0.06) { idx = mid; lo = mid + 1; } else { hi = mid - 1; }
      }
      setActiveLine(idx);
    if (S.pick != null) return;

      /* 当前句逐字点亮：整句切成单字，时间按字数平摊，越过一个字就点亮一个 */
      if (S.fullOpen) {
        const line = idx >= 0 ? S.lyric.lines[idx] : null;
        let p = 0;
        if (line) {
          const end = idx + 1 < S.lyric.lines.length ? S.lyric.lines[idx + 1].t : line.t + 6;
          const span = Math.max(0.4, end - line.t);
          p = Math.min(1, Math.max(0, (t - line.t) / span));
        }
        const q = Math.round(p * 200) / 2;
        if (q !== lastPaint.lrc) {
          lastPaint.lrc = q;
          S.litCount = Math.round((q / 100) * (S.chars.length || 0));
          paintLit();
        }
      }
    }
  }

  /* rAF 驱动进度环与歌词，timeupdate 只作兜底 */
  let rafId = 0;
  function rafLoop() {
    tick();
    rafId = S.playing ? requestAnimationFrame(rafLoop) : 0;
  }
  function startTicker() {
    if (!rafId && S.playing) rafId = requestAnimationFrame(rafLoop);
  }

  let barHideTimer = 0;
  function setPlaying(flag) {
    S.playing = !!flag;
    /* 底部条只在真的有音乐在响的时候出现；暂停 3 秒后自动收起 */
    clearTimeout(barHideTimer);
    if (S.playing) {
      if (!S.collapsed) refs.bar.classList.add('show');
      refs.launcher.classList.add('is-hidden');
    } else {
      /* 暂停 3 秒后收条，把右下角的音乐胶囊放回来，随时能再叫出播放器 */
      barHideTimer = setTimeout(() => {
        if (S.playing || S.collapsed) return;
        refs.bar.classList.remove('show');
        refs.launcher.classList.remove('is-hidden');
      }, 3000);
    }
    refs.bar.classList.toggle('playing', S.playing);
    refs.full.classList.toggle('playing', S.playing);
    if (refs.orb) refs.orb.classList.toggle('playing', S.playing);
    const icon = S.playing ? I.pause : I.play;
    refs.barPlay.innerHTML = icon;
    refs.fPlay.innerHTML = icon;
    refs.sidePlay.innerHTML = icon;
    refs.barPlay.title = refs.fPlay.title = S.playing ? '暂停' : '播放';
    paintCards();
    if (S.playing) { tick(); startTicker(); wakeChrome(); } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      stopIdle();
    }
  }

  function toggle() {
    if (!S.cur) {
      if (S.tracks.length) playIndex(S.index >= 0 ? S.index : 0);
      else { openSheet(); toast('先选择一个音乐文件夹'); }
      return;
    }
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  function seekBy(sec) {
    if (!S.cur) return;
    const d = audioDuration();
    audio.currentTime = Math.min(Math.max(0, (audio.currentTime || 0) + sec), d || 0);
    tick();
  }

  function nextIndex(step) {
    const n = S.tracks.length;
    if (!n) return -1;
    if (S.shuffle && step > 0) {
      let i = S.index;
      if (n > 1) while (i === S.index) i = Math.floor(Math.random() * n);
      return i;
    }
    const i = S.index + step;
    if (i < 0) return n - 1;
    if (i >= n) return 0;
    return i;
  }

  function next(auto) {
    if (!S.tracks.length) return;
    if (auto && S.repeat === 'off' && S.index >= S.tracks.length - 1) {
      audio.pause();
      return;
    }
    playIndex(nextIndex(1));
  }

  function prev() {
    if (!S.tracks.length) return;
    if ((audio.currentTime || 0) > 3.2) { audio.currentTime = 0; tick(); return; }
    playIndex(nextIndex(-1));
  }

  function playIndex(i, opts) {
    if (!S.tracks.length) return;
    let idx = i;
    if (idx < 0) idx = 0;
    if (idx >= S.tracks.length) idx = 0;
    S.index = idx;
    loadTrack(S.tracks[idx], opts && opts.autoplay !== false);
  }

  /* 本地标签缺封面/歌词时，联网补一次并缓存（主进程落盘，二次秒开） */
  const enrichCache = new Map();
  const enrichInflight = new Map();
  const enrichQueue = [];
  let enrichRunning = 0;

  function enrichPath(p) {
    if (!p) return Promise.resolve(null);
    if (enrichCache.has(p)) return Promise.resolve(enrichCache.get(p));
    if (enrichInflight.has(p)) return enrichInflight.get(p);
    const pr = new Promise((resolve) => enrichQueue.push({ p, resolve }));
    enrichInflight.set(p, pr);
    pumpEnrich();
    return pr;
  }

  function pumpEnrich() {
    while (enrichRunning < 2 && enrichQueue.length) {
      const job = enrichQueue.shift();
      enrichRunning++;
      Promise.resolve()
        .then(() => api.music.enrich(job.p))
        .catch(() => null)
        .then((r) => {
          enrichRunning--;
          enrichInflight.delete(job.p);
          if (r) enrichCache.set(job.p, r);
          job.resolve(r);
          applyEnriched(job.p, r);
          pumpEnrich();
        });
    }
  }

  function applyEnriched(p, r) {
    if (!r) return;
    const t = S.tracks.find((x) => x.path === p);
    if (t) {
      if (r.art) t.art = r.art;
      if (r.lyrics && !t.lyrics) t.lyrics = r.lyrics;
    }
    if (S.cur && S.cur.path === p) {
      if (r.lyrics) {
        S.lyric = parseLrc(r.lyrics.text || '');
        renderLyrics();
        if (S.fullOpen) paintFsFocus(S.lyric.active);
      }
      paint();
    }
    paintCardArt(p);
    paintCardLabel(p, r);
    if (!r.art) retryArt(p, 0);
  }

  /* 封面偶发下载失败时不能就此空着：隔几秒再问一次主进程并重绘这张卡 */
  const artRetryState = new Map();
  function retryArt(p, n) {
    if (!p || n >= 2) return;
    if ((artRetryState.get(p) || 0) > n) return;
    artRetryState.set(p, n + 1);
    setTimeout(() => {
      if (!cardIndex.has(p)) return;
      enrichCache.delete(p);
      api.music.enrich(p).then((r) => {
        if (r) enrichCache.set(p, r);
        if (r && r.art) { paintCardArt(p); paintCardLabel(p, r); return; }
        retryArt(p, n + 1);
      }).catch(() => retryArt(p, n + 1));
    }, 5000 + n * 6000);
  }

  /* 识别出歌名/歌手后，主页音频卡直接显示「歌名 · 歌手」，原始文件名留在 title 里 */
  function paintCardLabel(p, r) {
    const set = cardIndex.get(p);
    if (!set || !r) return;
    const title = String(r.title || '').trim();
    const artist = String(r.artist || '').trim();
    if (!title) return;
    const label = artist && artist !== '未知艺术家' ? title + ' · ' + artist : title;
    for (const card of set) {
      if (!card.isConnected) { set.delete(card); continue; }
      const nm = card.querySelector('.nm');
      if (!nm) continue;
      if (nm.dataset.rawName == null) nm.dataset.rawName = nm.textContent || '';
      if (nm.textContent !== label) nm.textContent = label;
      nm.title = nm.dataset.rawName;
    }
  }

  /* 补到封面后只刷新这一张卡，别再来一次全表扫描 */
  function paintCardArt(p) {
    const set = cardIndex.get(p);
    if (!set) return;
    const r = enrichCache.get(p);
    const trk = S.tracks.find((x) => x.path === p);
    const art = (trk && trk.art) || (r && r.art) || '';
    if (!art) return;
    for (const card of set) {
      if (!card.isConnected) { set.delete(card); continue; }
      const thumb = card.querySelector('.thumb');
      if (!thumb) continue;
      thumb.classList.add('mu-has-art');
      thumb.style.backgroundImage = 'url("' + mediaUrl(art) + '")';
      thumb.querySelectorAll('.ph, .kind-cover').forEach((n) => { n.style.display = 'none'; });
    }
  }

  function loadTrack(t, autoplay) {
    if (!t) return;
    S.cur = t;
    audio.src = mediaUrl(t.path);
    audio.volume = S.muted ? 0 : S.volume;
    S.lyric = parseLrc(t.lyrics && t.lyrics.text ? t.lyrics.text : '');
    renderLyrics();
    paint();
    saveSettings({ lastPath: t.path });
    if (autoplay !== false) audio.play().catch(() => toast('这个文件无法播放：' + t.name));
    if (S.sheetOpen) {
      const row = refs.listBox.querySelector('.mu-row.on');
      if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    }
    if (!t.art || !t.lyrics) {
      const hit = enrichCache.get(t.path);
      if (hit) applyEnriched(t.path, hit);
      enrichPath(t.path).then((r) => applyEnriched(t.path, r));
    }
  }

  async function playPath(path) {
    let i = S.tracks.findIndex((t) => t.path === path);
    if (i >= 0) { playIndex(i); return; }
    const t = await api.music.probe(path);
    if (!t) { toast('无法读取这个音频文件'); return; }
    S.tracks.push(t);
    S.index = S.tracks.length - 1;
    loadTrack(t, true);
    renderList();
    renderQueue();
  }

  /* ───────────────────────────── 界面绘制 ───────────────────────────── */

  function artHtml(t, cls) {
    if (t && t.art) {
      return `<img src="${esc(mediaUrl(t.art))}" alt="" draggable="false">`;
    }
    return `<span class="mu-art-ph">${I.disc}</span>`;
  }

  function paint() {
    const t = S.cur;
    const title = t ? t.title : '未在播放';
    const sub = t ? [t.artist, t.album].filter(Boolean).join(' · ') : '点击右侧按钮打开音乐库';

    refs.barTitle.textContent = title;
    refs.barSub.textContent = t ? (t.artist || '未知艺术家') + ' · ' + (t.album || '未知专辑') : sub;
    refs.barArt.innerHTML = artHtml(t) + `<span class="mu-eq-wrap"><span class="mu-eq"><i></i><i></i><i></i></span></span>`;
    paintOrb(t);

    refs.sideArt.innerHTML = artHtml(t) + '<span class="mu-expand-hint">' + I.expand + '全屏</span>';
    refs.sideT.textContent = title;
    refs.sideA.textContent = t ? [t.artist, t.album].filter(Boolean).join(' · ') + (t.year ? ' · ' + t.year : '') : '选一首本地音乐开始';

    const meta = t ? [t.artist || '未知艺术家', t.album, t.year].filter(Boolean).join(' · ') : '选一首本地音乐开始';
    refs.fsTitle.textContent = title;
    refs.fsSub.textContent = t ? meta : '';
    refs.dockT.textContent = title;
    refs.dockA.textContent = meta;
    refs.fsArt.innerHTML = artHtml(t);
    const nmForHue = t ? (t.title || t.name || '') : '';
    let hueForCover = 0;
    for (let i = 0; i < nmForHue.length; i++) hueForCover = (hueForCover * 31 + nmForHue.charCodeAt(i)) % 360;
    /* 有封面用封面；没有封面也不留纯黑：用歌名生成一层稳定的氛围渐变（与主页生成封面同色系） */
    const cover = t && t.art
      ? 'url("' + mediaUrl(t.art) + '")'
      : 'radial-gradient(circle at 26% 18%, hsl(' + hueForCover + ' 70% 46% / .78), transparent 56%), '
        + 'radial-gradient(circle at 82% 78%, hsl(' + ((hueForCover + 46) % 360) + ' 72% 42% / .7), transparent 60%), '
        + 'linear-gradient(152deg, hsl(' + hueForCover + ' 52% 16%), #0a0a0c 72%)';
    if (refs.fsCover.style.backgroundImage !== cover) refs.fsCover.style.backgroundImage = cover;
    refs.fsCover.classList.toggle('none', !t);
    if (refs.fsPosterArt && refs.fsPosterArt.style.backgroundImage !== cover) {
      refs.fsPosterArt.style.backgroundImage = cover;
      refs.fsPoster.classList.toggle('none', !(t && t.art));
    }

    document.body.classList.toggle('mu-playing', !!t && S.playing);
    refs.launcher.classList.toggle('is-hidden', !!t && (S.playing || S.collapsed));
    /* 只有真的在响才亮条；收起状态不再显示整条播放器 */
    refs.bar.classList.toggle('show', !!t && S.playing && !S.collapsed);

    refs.shuffle.classList.toggle('on', S.shuffle);
    refs.repeat.classList.toggle('on', S.repeat !== 'off');
    refs.repeat.innerHTML = S.repeat === 'one' ? I.repeatOne : I.repeat;
    refs.repeat.title = S.repeat === 'one' ? '单曲循环' : S.repeat === 'all' ? '列表循环' : '不循环';
    refs.mute.innerHTML = S.muted || S.volume === 0 ? I.mute : I.vol;
    refs.volFill.style.width = (S.muted ? 0 : S.volume * 100).toFixed(1) + '%';

    tick();
    paintRows();
    paintCards();
  }

  function paintRows() {
    const path = S.cur ? S.cur.path : '';
    refs.listBox.querySelectorAll('.mu-row').forEach((r) => {
      const on = r.dataset.path === path;
      r.classList.toggle('on', on);
      const idx = r.querySelector('.mu-row-idx');
      if (idx) {
        if (on) idx.innerHTML = '<span class="mu-eq"><i></i><i></i><i></i></span>';
        else idx.textContent = idx.dataset.n || '';
      }
    });
    refs.queueList.querySelectorAll('.mu-row').forEach((r) => {
      const on = r.dataset.path === path;
      r.classList.toggle('on', on);
      const idx = r.querySelector('.mu-row-idx');
      if (idx) {
        if (on) idx.innerHTML = '<span class="mu-eq"><i></i><i></i><i></i></span>';
        else idx.textContent = idx.dataset.n || '';
      }
    });
  }

  /* 卡片索引：路径 → 卡片节点集合。以前每次 paint 都全表 querySelectorAll，
     几千张图滚一下就要扫一遍，改成只动「上一首 + 当前这首」两张卡的类名。 */
  const cardIndex = new Map();
  const libPaths = new Set();
  /* 非音乐库音频的联网补图额度：一次会话最多 30 个 */
  let foreignBudget = 30;
  let paintedCardPath = '';

  function paintCards() {
    const path = S.cur ? S.cur.path : '';
    const touched = new Set([paintedCardPath, path]);
    paintedCardPath = path;
    for (const p of touched) {
      if (!p) continue;
      const set = cardIndex.get(p);
      if (!set) continue;
      for (const c of set) {
        if (!c.isConnected) { set.delete(c); continue; }
        const on = p === path;
        c.classList.toggle('mu-playing', on);
        const b = c.querySelector('.mu-card-play');
        if (b) b.innerHTML = on && S.playing ? I.pause : I.play;
      }
    }
  }

  function rowHtml(t, n) {
    const art = t.art ? `<img src="${esc(mediaUrl(t.art))}" alt="" draggable="false">` : I.note;
    const bad = t.playable === false ? '<span class="mu-row-bad">格式</span>' : '';
    const dur = t.duration ? fmtTime(t.duration) : '';
    return `<div class="mu-row" data-path="${esc(t.path)}" title="${esc(t.name)}">
      <span class="mu-row-idx" data-n="${n}">${n}</span>
      <span class="mu-row-art">${art}</span>
      <span class="mu-row-main">
        <span class="mu-row-t">${esc(t.title)}</span>
        <span class="mu-row-a">${esc(t.artist || '未知艺术家')}${t.album ? ' · ' + esc(t.album) : ''}</span>
      </span>
      ${bad}
      <span class="mu-row-d">${dur}</span>
    </div>`;
  }

  function renderList() {
    const box = refs.listBox;
    if (!S.tracks.length) {
      box.innerHTML = `<div class="mu-empty">
        ${I.note}
        <div>还没有找到本地音乐<br>选择一个包含音频文件的文件夹，会自动读取标签、封面与同名歌词</div>
        <button class="mu-btn primary" data-act="pick" title="选择音乐文件夹" style="width:auto;padding:0 16px;border-radius:12px;height:34px;font-size:12.5px;color:#fff">选择音乐文件夹</button>
      </div>`;
      return;
    }
    const q = S.search.trim().toLowerCase();
    const list = q
      ? S.tracks.filter((t) => (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase().includes(q))
      : S.tracks;
    if (!list.length) {
      box.innerHTML = `<div class="mu-empty">没有匹配「${esc(S.search)}」的歌曲</div>`;
      return;
    }
    const out = [];
    let lastKey = '';
    let n = 0;
    for (const t of list) {
      const key = t.dir + '|' + t.album;
      if (key !== lastKey) {
        out.push(`<div class="mu-group-h">${esc(t.album || '未知专辑')}${t.year ? ' · ' + esc(t.year) : ''}</div>`);
        lastKey = key;
      }
      n++;
      out.push(rowHtml(t, t.track || n));
    }
    box.innerHTML = out.join('');
    paintRows();
  }

  function renderQueue() {
    refs.queueCount.textContent = S.tracks.length ? S.tracks.length + ' 首' : '';
    if (!S.tracks.length) {
      refs.queueList.innerHTML = '<div class="mu-empty">队列是空的</div>';
      return;
    }
    refs.queueList.innerHTML = S.tracks.map((t, i) => rowHtml(t, i + 1)).join('');
    paintRows();
  }

  function updateCount() {
    if (S.scanning) { refs.count.textContent = '正在扫描…'; return; }
    const albums = new Set(S.tracks.map((t) => t.dir + '|' + t.album)).size;
    refs.count.textContent = S.tracks.length ? `${S.tracks.length} 首 · ${albums} 张专辑` : (S.root ? '这个文件夹里没有音频' : '尚未选择文件夹');
  }

  /* ───────────────────────────── 抽屉开合 ───────────────────────────── */

  function openSheet() {
    if (S.fullOpen) return;
    if (S.sheetOpen) return;
    S.sheetOpen = true;
    refs.sheet.hidden = false;
    refs.scrim.hidden = false;
    refs.sheet.style.setProperty('--mu-drag', '0px');
    requestAnimationFrame(() => {
      refs.sheet.classList.add('show');
      refs.scrim.classList.add('show');
    });
    renderList();
    renderQueue();
  }

  function closeSheet() {
    if (!S.sheetOpen) return;
    S.sheetOpen = false;
    refs.sheet.classList.remove('show');
    refs.scrim.classList.remove('show');
    setTimeout(() => {
      /* 只看抽屉自己的开关状态。原来还要求 !S.fullOpen，一旦在全屏里关过抽屉，
         这个定时器就永远跳过，遮罩留在 DOM 里变成一张看不见的点击黑洞 */
      if (S.sheetOpen) return;
      refs.sheet.hidden = true;
      refs.scrim.hidden = true;
    }, 500);
  }

  function circleFrom(el) {
    const box = refs.full.getBoundingClientRect();
    const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const ox = r ? r.left + r.width / 2 - box.left : box.width / 2;
    const oy = r ? r.top + r.height / 2 - box.top : box.height + 40;
    const corners = [[0, 0], [box.width, 0], [0, box.height], [box.width, box.height]];
    const rad = Math.max.apply(null, corners.map(([x, y]) => Math.hypot(x - ox, y - oy))) * 1.15 + 80;
    refs.full.style.setProperty('--mu-ox', ox.toFixed(0) + 'px');
    refs.full.style.setProperty('--mu-oy', oy.toFixed(0) + 'px');
    refs.full.style.setProperty('--mu-r', rad.toFixed(0) + 'px');
  }

  /* Folia 那套：只有鼠标动才有顶栏与底栏，停下 2.6 秒连光标一起藏掉 */
  let idleTimer = 0;
  function stopIdle() {
    clearTimeout(idleTimer);
    idleTimer = 0;
    refs.full.classList.remove('idle');
  }
  function wakeChrome() {
    if (!S.fullOpen) return;
    refs.full.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = 0;
    if (!S.playing) return;
    idleTimer = setTimeout(() => {
      idleTimer = 0;
      if (S.fullOpen && S.playing) refs.full.classList.add('idle');
    }, 2600);
  }

  function openFull(originEl, mode) {
    if (S.fullOpen) return;
    if (S.sheetOpen) closeSheet();
    S.fullOpen = true;
    /* 收起动画还没走完就重新进全屏：必须清掉 closing，
       否则 .mu-full.closing{pointer-events:none} 会一直挂着，整个全屏点了没反应 */
    if (S.closeTimer) { clearTimeout(S.closeTimer); S.closeTimer = 0; }
    document.body.classList.add('mu-full-open');
    refs.full.hidden = false;
    refs.full.classList.remove('closing', 'idle');
    refs.full.classList.toggle('slide', mode === 'slide');
    circleFrom(originEl);
    paintFsFocus(S.lyric.active);
    wakeChrome();
    /* 只在动画期间提升合成层，动画结束立刻收回，避免常驻大图层拖慢其它交互 */
    refs.full.style.willChange = 'clip-path, transform';
    void refs.full.offsetWidth;
    requestAnimationFrame(() => {
      refs.full.classList.add('open');
      paintFsFocus(S.lyric.active);
    });
    setTimeout(() => { if (!S.fullOpen || !refs.full.classList.contains('closing')) refs.full.style.willChange = ''; }, 640);
  }

  function closeFull() {
    if (!S.fullOpen) return;
    S.pick = null;
    clearTimeout(pickTimer);
    refs.full.classList.remove('scrubbing');
    S.fullOpen = false;
    stopIdle();
    refs.full.classList.add('closing');
    refs.full.style.willChange = 'clip-path, transform';
    refs.full.classList.remove('open');
    closeQueue();
    S.closeTimer = setTimeout(() => {
      S.closeTimer = 0;
      if (S.fullOpen) return;
      refs.full.hidden = true;
      document.body.classList.remove('mu-full-open');
      refs.full.classList.remove('slide', 'closing');
      refs.full.style.willChange = '';
    }, 620);
    /* 收起就退回底部迷你条，不弹音乐库（用户明确不要） */
    setTimeout(() => {
      if (S.fullOpen) return;
      refs.bar.classList.toggle('show', !!S.cur && S.playing);
    }, 240);
  }

  function openQueue() {
    stopIdle();
    refs.queue.classList.add('show');
    renderQueue();
  }
  function closeQueue() { refs.queue.classList.remove('show'); }

  /* ───────────────────────────── 收起 / 展开 ───────────────────────────── */

  function paintOrb(t) {
    if (!refs.orb || !refs.orbArt) return;
    const art = t && t.art ? mediaUrl(t.art) : '';
    refs.orbArt.classList.toggle('has-art', !!art);
    refs.orbArt.style.backgroundImage = art ? 'url("' + art + '")' : '';
    if (!art) refs.orbArt.innerHTML = '<span class="mu-orb-ph">' + I.note + '</span>';
    else refs.orbArt.innerHTML = '';
    if (refs.orbIco) refs.orbIco.innerHTML = I.expand;
    refs.orb.title = t ? ('展开播放器 · ' + (t.title || '')) : '展开播放器';
    refs.orb.classList.toggle('playing', !!S.playing);
  }

  function setCollapsed(on) {
    if (on && !S.cur) return;
    S.collapsed = !!on;
    if (S.collapsed) {
      refs.bar.classList.remove('show');
      refs.bar.classList.add('collapsed');
      refs.launcher.classList.add('is-hidden');
      refs.orb.hidden = false;
      paint();
      requestAnimationFrame(() => refs.orb.classList.add('show'));
      return;
    }
    refs.orb.classList.remove('show');
    refs.bar.classList.remove('collapsed');
    paint();
    requestAnimationFrame(() => refs.bar.classList.add('show'));
    setTimeout(() => { if (!S.collapsed) refs.orb.hidden = true; }, 340);
  }

  /* ───────────────────────────── 交互绑定 ───────────────────────────── */

  function bindDrag(zone, onMove, onEnd) {
    let active = false;
    const ratioOf = (e) => {
      const r = zone.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
    };
    zone.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      active = true;
      zone.classList.add('dragging');
      try { zone.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      onMove(ratioOf(e), true);
      e.stopPropagation();
    });
    zone.addEventListener('pointermove', (e) => {
      if (!active) return;
      onMove(ratioOf(e), true);
    });
    const done = (e) => {
      if (!active) return;
      active = false;
      zone.classList.remove('dragging');
      onEnd(ratioOf(e));
    };
    zone.addEventListener('pointerup', done);
    zone.addEventListener('pointercancel', done);
  }

  function bindUi() {
    /* mini 条 */
    refs.launcher.addEventListener('click', () => openSheet());
    refs.barArt.addEventListener('click', (e) => { if (S.cur) openFull(e.currentTarget, 'circle'); else openSheet(); });
    refs.barMeta.addEventListener('click', () => openSheet());
    refs.barPrev.addEventListener('click', prev);
    refs.barPlay.addEventListener('click', toggle);
    refs.barNext.addEventListener('click', () => next(false));
    refs.barList.addEventListener('click', () => openSheet());
    refs.barHide.addEventListener('click', () => setCollapsed(true));
    refs.orb.addEventListener('click', () => {
      /* 查看器里整条播放器会压住文档/图片，这里改成直接进全屏播放器 */
      if (document.body.classList.contains('viewer-open')) { openFull(refs.orb, 'circle'); return; }
      setCollapsed(false);
    });
    bindDrag(refs.barProg, (ratio, live) => {
      const d = audioDuration();
      refs.barProgFill.style.width = (ratio * 100).toFixed(1) + '%';
      if (!live) return;
      refs.curTime.textContent = fmtTime(ratio * d);
    }, (ratio) => {
      const d = audioDuration();
      if (d) audio.currentTime = ratio * d;
      tick();
    });

    /* 抽屉 */
    refs.scrim.addEventListener('click', closeSheet);
    refs.sheetClose.addEventListener('click', closeSheet);
    refs.pick.addEventListener('click', pickFolder);
    refs.rescan.addEventListener('click', () => rescan());
    refs.sideArt.addEventListener('click', (e) => openFull(e.currentTarget, 'circle'));
    refs.sideFull.addEventListener('click', (e) => openFull(e.currentTarget, 'circle'));
    refs.sidePrev.addEventListener('click', prev);
    refs.sidePlay.addEventListener('click', toggle);
    refs.sideNext.addEventListener('click', () => next(false));

    refs.listBox.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) { if (act.dataset.act === 'pick') pickFolder(); return; }
      const row = e.target.closest('.mu-row');
      if (!row) return;
      const path = row.dataset.path;
      const i = S.tracks.findIndex((t) => t.path === path);
      if (i >= 0) playIndex(i);
    });
    refs.listBox.addEventListener('dblclick', (e) => {
      if (e.target.closest('.mu-row')) openFull(refs.sideArt, 'circle');
    });

    let searchTimer = 0;
    refs.search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { S.search = refs.search.value; renderList(); }, 140);
    });

    /* 抽屉上滑 → 全屏；下滑 → 收起 */
    let gd = null;
    refs.grip.addEventListener('pointerdown', (e) => {
      gd = { y: e.clientY };
      refs.sheet.classList.add('dragging');
      try { refs.grip.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
    });
    refs.grip.addEventListener('pointermove', (e) => {
      if (!gd) return;
      const dy = e.clientY - gd.y;
      refs.sheet.style.setProperty('--mu-drag', Math.min(0, dy) + 'px');
      refs.sheet.style.opacity = String(Math.max(0.55, 1 + dy / 700));
    });
    const gripEnd = (e) => {
      if (!gd) return;
      const dy = e.clientY - gd.y;
      gd = null;
      refs.sheet.classList.remove('dragging');
      refs.sheet.style.setProperty('--mu-drag', '0px');
      refs.sheet.style.opacity = '';
      if (dy < -56) openFull(refs.sideArt, 'slide');
      else if (dy > 90) closeSheet();
    };
    refs.grip.addEventListener('pointerup', gripEnd);
    refs.grip.addEventListener('pointercancel', gripEnd);

    /* 全屏 */
    refs.fsClose.addEventListener('click', closeFull);
    refs.fsArt.addEventListener('click', closeFull);
    refs.fsQueue.addEventListener('click', () => {
      if (refs.queue.classList.contains('show')) closeQueue(); else openQueue();
    });
    refs.queueClose.addEventListener('click', closeQueue);
    refs.queueList.addEventListener('click', (e) => {
      const row = e.target.closest('.mu-row');
      if (!row) return;
      const i = S.tracks.findIndex((t) => t.path === row.dataset.path);
      if (i >= 0) playIndex(i);
    });
    refs.fPrev.addEventListener('click', prev);
    refs.fPlay.addEventListener('click', toggle);
    refs.fNext.addEventListener('click', () => next(false));
    refs.shuffle.addEventListener('click', () => {
      S.shuffle = !S.shuffle;
      paint();
      saveSettings({ shuffle: S.shuffle });
    });
    refs.repeat.addEventListener('click', () => {
      S.repeat = S.repeat === 'all' ? 'one' : S.repeat === 'one' ? 'off' : 'all';
      paint();
      saveSettings({ repeat: S.repeat });
    });
    refs.mute.addEventListener('click', () => {
      S.muted = !S.muted;
      audio.volume = S.muted ? 0 : S.volume;
      paint();
    });

    bindDrag(refs.prog, (ratio, live) => {
      refs.progFill.style.width = (ratio * 100).toFixed(1) + '%';
      refs.progKnob.style.left = (ratio * 100).toFixed(1) + '%';
      if (!live) return;
      refs.curTime.textContent = fmtTime(ratio * audioDuration());
    }, (ratio) => {
      const d = audioDuration();
      if (d) audio.currentTime = ratio * d;
      tick();
    });

    bindDrag(refs.vol, (ratio) => {
      S.volume = ratio;
      S.muted = false;
      audio.volume = ratio;
      refs.volFill.style.width = (ratio * 100).toFixed(1) + '%';
      refs.mute.innerHTML = I.vol;
    }, () => saveSettings({ volume: S.volume }));

    refs.full.addEventListener('pointermove', wakeChrome, { passive: true });
    refs.full.addEventListener('pointerdown', wakeChrome, { passive: true });

    /* 全屏下滑收起 */
    let fd = null;
    const swipeTargets = [refs.fsArt, refs.fsTop];
    for (const zone of swipeTargets) {
      if (!zone) continue;
      zone.addEventListener('pointerdown', (e) => { fd = { y: e.clientY, moved: 0 }; });
      zone.addEventListener('pointermove', (e) => {
        if (!fd) return;
        fd.moved = e.clientY - fd.y;
        if (fd.moved > 0) refs.full.style.transform = 'translateY(' + Math.min(fd.moved, 260) + 'px)';
      });
      zone.addEventListener('pointerup', () => {
        if (!fd) return;
        const dy = fd.moved;
        fd = null;
        refs.full.style.transform = '';
        if (dy > 110) closeFull();
      });
      zone.addEventListener('pointercancel', () => { fd = null; refs.full.style.transform = ''; });
    }

    /* 键盘：只在全屏时接管 */
    document.addEventListener('keydown', (e) => {
      if (!S.fullOpen) return;
      wakeChrome();
      if (e.key === 'Escape') { closeFull(); e.preventDefault(); e.stopPropagation(); return; }
      if (e.code === 'Space') { toggle(); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'ArrowRight') { seekBy(5); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'ArrowLeft') { seekBy(-5); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'ArrowUp') { S.volume = Math.min(1, S.volume + 0.05); audio.volume = S.volume; paint(); e.preventDefault(); return; }
      if (e.key === 'ArrowDown') { S.volume = Math.max(0, S.volume - 0.05); audio.volume = S.volume; paint(); e.preventDefault(); }
    }, true);

    window.addEventListener('resize', () => {
      if (!S.fullOpen) return;
      circleFrom(refs.fsArt);
      lastPaint.lrc = -1;
    });

    /* 音频事件 */
    audio.addEventListener('play', () => {
      /* 视频/实况/卡片音频正在播放时，全局音乐自动让位 */
      if (extFocus > 0) { try { audio.pause(); } catch { /* ignore */ } return; }
      setPlaying(true);
    });
    audio.addEventListener('pause', () => setPlaying(false));
    audio.addEventListener('timeupdate', tick);
    audio.addEventListener('loadedmetadata', () => {
      if (S.cur && (!S.cur.duration || S.cur.duration < 1) && Number.isFinite(audio.duration)) {
        S.cur.duration = audio.duration;
        paintRows();
      }
      tick();
    });
    audio.addEventListener('ended', () => {
      if (S.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
      next(true);
    });
    audio.addEventListener('error', () => {
      if (!S.cur) return;
      toast('无法播放：' + S.cur.name + '（格式或文件已移动）');
      setPlaying(false);
    });
  }

  /* ───────────────────────────── 数据 ───────────────────────────── */

  let saveTimer = 0;
  function saveSettings(patch) {
    clearTimeout(saveTimer);
    const data = Object.assign({}, patch);
    if (patch.volume == null) delete data.volume;
    saveTimer = setTimeout(() => { api.music.save(Object.assign({ volume: S.volume }, data)).catch(() => {}); }, 600);
  }

  async function rescan() {
    if (S.scanning) return;
    S.scanning = true;
    updateCount();
    try {
      const data = await api.music.scan(S.root);
      S.tracks = (data && data.tracks) || [];
      libPaths.clear();
      for (const t of S.tracks) libPaths.add(t.path);
      S.root = (data && data.root) || S.root;
      if (!S.cur) {
        const last = S.tracks.find((t) => t.path === S.lastPath);
        if (last) loadTrack(last, false);
      }
      renderList();
      renderQueue();
    } catch {
      toast('音乐扫描失败，请检查文件夹');
    }
    S.scanning = false;
    updateCount();
  }

  async function pickFolder() {
    const r = await api.music.pick();
    if (!r || r.canceled || !r.root) return;
    S.root = r.root;
    await api.music.save({ root: r.root });
    await rescan();
    toast(S.tracks.length ? '已加载 ' + S.tracks.length + ' 首音乐' : '这个文件夹里没有音频文件');
  }

  /* ───────────────────────────── 网格里的音频卡 ───────────────────────────── */

  /* 只处理「新出现的卡片」。旧版每帧全量 querySelectorAll('.card') + paintCards()，
     照片一多（几千张）滚动时每帧扫全表，界面就像卡死 —— 这里改成增量。 */
  function ensureGenCover(thumb, p, trk) {
    let gen = thumb.querySelector('.mu-gen-cover');
    if (!gen) {
      gen = document.createElement('div');
      gen.className = 'mu-gen-cover';
      thumb.appendChild(gen);
    }
    if (gen.dataset.for === p) return;
    gen.dataset.for = p;
    const nm = (trk && (trk.title || trk.name)) || String(p || '').split(/[\\/]/).pop() || '♪';
    let hue = 0;
    for (let i = 0; i < nm.length; i++) hue = (hue * 31 + nm.charCodeAt(i)) % 360;
    gen.style.setProperty('--mu-h', String(hue));
    /* 没联网识别到封面时不再放一个大字，改成一个干净的唱片封面占位 */
    gen.innerHTML = '<span class="mu-gen-ring"></span>'
      + '<span class="mu-gen-mark">' + I.note + '</span>'
      + '<span class="mu-gen-eq"><i></i><i></i><i></i><i></i></span>';
  }

  function decorate(list) {
    const cards = list && list.length ? list : document.querySelectorAll('.card[data-path]');
    for (const card of cards) {
      if (!card || card.nodeType !== 1) continue;
      if (card.classList.contains('mu-card')) continue;
      const p = card.dataset.path;
      if (!p || !AUDIO_EXT.has(extOf(p))) continue;
      card.classList.add('mu-card');
      const thumb = card.querySelector('.thumb');
      if (thumb && !thumb.querySelector('.mu-card-play')) {
        const b = document.createElement('span');
        b.className = 'mu-card-play';
        b.innerHTML = I.play;
        thumb.appendChild(b);
      }
      if (S.cur && S.cur.path === p) card.classList.add('mu-playing');
      let set = cardIndex.get(p);
      if (!set) cardIndex.set(p, set = new Set());
      set.add(card);

      /* 封面缩略图：用真实封面铺满卡片缩略图；没有就先放一张稳定的生成封面，再联网补 */
      const trk = S.tracks.find((x) => x.path === p);
      if (thumb) ensureGenCover(thumb, p, trk);
      const cached = enrichCache.get(p);
      /* 网格重建（换目录、改缩放）后，卡片是新的 DOM，缓存里的「歌名 · 歌手」要重新落上去 */
      if (cached) paintCardLabel(p, cached);
      const art = (trk && trk.art) || (cached && cached.art) || '';
      if (thumb) {
        if (art) {
          thumb.classList.add('mu-has-art');
          thumb.style.backgroundImage = 'url("' + mediaUrl(art) + '")';
          thumb.querySelectorAll('.ph, .kind-cover').forEach((n) => { n.style.display = 'none'; });
        }
        /* 有封面也可能还没有歌名：主进程落盘的识别结果是秒回的，补一次成本很低 */
        if ((!art || !(cached && cached.title)) && (libPaths.has(p) || foreignBudget > 0)) {
          /* 音乐库里的歌照常补；相册里顺手点开的音频只给有限的额度，
             否则一个塞了几百个录音的目录会把主进程和网络占满（这就是之前的卡死） */
          if (!libPaths.has(p) && !art) foreignBudget -= 1;
          if (!cached) enrichPath(p);
          else if (!cached.title) retryArt(p, 0);
        }
      }
    }
  }

  /* 新卡片积攒到下一帧再处理，单帧最多 300 张，剩下的下一帧继续 —— 保证不长时间占住主线程 */
  const pendingCards = new Set();
  let decorateRaf = 0;
  /* 网格有时整块塞进一个 wrapper，addedNodes 里拿到的是容器而不是卡片，
     这里把容器里的 .card[data-path] 一并展开，避免首屏音频卡没人管。 */
  function enqueueCard(n) {
    if (!n || n.nodeType !== 1) return;
    if (n.matches && n.matches('.card[data-path]')) { pendingCards.add(n); return; }
    if (n.querySelectorAll) {
      const inner = n.querySelectorAll('.card[data-path]');
      for (const c of inner) pendingCards.add(c);
    }
  }
  function scheduleDecorate(added) {
    if (added) for (const n of added) enqueueCard(n);
    if (decorateRaf) return;
    let fired = false;
    const run = () => {
      if (fired) return;
      fired = true;
      decorateRaf = 0;
      const batch = [];
      for (const n of pendingCards) {
        batch.push(n);
        pendingCards.delete(n);
        if (batch.length >= 120) break;
      }
      if (pendingCards.size) scheduleDecorate();
      if (batch.length) decorate(batch);
    };
    /* 窗口最小化 / 被遮挡时 requestAnimationFrame 会被浏览器暂停，
       只靠 rAF 会让音频卡一直不补封面，所以再加一个定时兜底。 */
    decorateRaf = requestAnimationFrame(run) || 1;
    setTimeout(run, 180);
  }

  function watchGrid() {
    const grid = document.getElementById('grid');
    if (!grid) { setTimeout(watchGrid, 400); return; }
    new MutationObserver((records) => {
      const added = [];
      for (const r of records) for (const n of r.addedNodes) added.push(n);
      scheduleDecorate(added.length ? added : null);
    }).observe(grid, { childList: true, subtree: true });
    /* 首屏已有的卡（恢复上次会话时可能已经渲染好）也要补一遍 */
    scheduleDecorate(Array.from(grid.querySelectorAll('.card[data-path]')));
  }

  /* 卡片点击 = 直接播放/暂停，不主动弹音乐库；双击不再进查看器 */
  function cardAudioOf(node) {
    if (!node || !node.closest) return null;
    if (node.closest('.mu-root')) return null;
    const card = node.closest('.card[data-path]');
    if (!card) return null;
    const p = card.dataset.path;
    return AUDIO_EXT.has(extOf(p)) ? { card, path: p } : null;
  }

  function intercept() {
    document.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      const hit = cardAudioOf(e.target);
      if (!hit) return;
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      /* 选择模式下点音乐卡是「勾选」，不能顺手开始播放 */
      if (document.body.classList.contains('batch-mode')) return;
      /* 不拦截冒泡：让主网格照常选中这一张，卡片浏览才能从当前项开始 */
      if (S.cur && S.cur.path === hit.path) toggle();
      else playPath(hit.path);
    }, true);

    document.addEventListener('dblclick', (e) => {
      const hit = cardAudioOf(e.target);
      if (!hit) return;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }

  /* 音频文件在库里默认被隐藏，这里只打开一次开关（会话内不重复） */
  async function ensureAudioVisible() {
    try {
      if (sessionStorage.getItem('mu.audio') === '1') return;
      const lib = await api.libraryGet();
      if (!lib) return;
      sessionStorage.setItem('mu.audio', '1');
      if (lib.settings && !lib.settings.audio) {
        lib.settings.audio = true;
        const r = await api.librarySet(lib);
        if (r && r.ok) location.reload();
      }
    } catch { /* 忽略 */ }
  }

  /* ───────────────────────────── 启动 ───────────────────────────── */

  async function boot() {
    build();
    bindUi();
    bindScrub();
    intercept();
    watchGrid();
    await ensureAudioVisible();

    let st = {};
    try { st = await api.music.settings(); } catch { st = {}; }
    S.root = st.root || st.defaultRoot || '';
    S.volume = typeof st.volume === 'number' ? st.volume : 0.8;
    S.shuffle = !!st.shuffle;
    S.repeat = st.repeat || 'all';
    S.lastPath = st.lastPath || '';
    audio.volume = S.volume;
    paint();

    if (S.root) await rescan();
    else updateCount();
    /* 首屏卡片可能在音乐模块就绪前就渲染完了，补两次全量同步兜底 */
    const syncAll = () => scheduleDecorate(Array.from(document.querySelectorAll('#grid .card[data-path]')));
    setTimeout(syncAll, 300);
    setTimeout(syncAll, 1600);
    /* mu-watchdog：网格若被整块替换（换目录、扫描结束重排），MutationObserver 可能挂空，
       这里低频兜底一次，保证音频卡一定会补上封面和歌名 */
    setInterval(() => {
      try {
        const miss = document.querySelectorAll('#grid .card[data-path]:not(.mu-card)');
        if (miss.length) scheduleDecorate(Array.from(miss).slice(0, 200));
      } catch { /* ignore */ }
    }, 1500);
  }

  function beginExternal() {
    if (extFocus++ > 0) return;
    extWasPlaying = !audio.paused && !!S.cur;
    if (extWasPlaying) { try { audio.pause(); } catch { /* ignore */ } }
  }

  function endExternal() {
    if (extFocus > 0) extFocus--;
    if (extFocus > 0) return;
    const want = extWasPlaying;
    extWasPlaying = false;
    if (want && S.cur && audio.paused) {
      const pr = audio.play();
      if (pr && typeof pr.catch === 'function') pr.catch(() => { /* ignore */ });
    }
  }

  /* 供卡片浏览 / 全屏查看器调用：播放视频、实况或卡片音频时先暂停音乐 */
  window.AlbumMusic = {
    beginExternal,
    /* 网格整块重绘后由 app.js 调用：把音频卡的封面/「歌名 · 歌手」重新贴上去 */
    syncCards: () => scheduleDecorate(Array.from(document.querySelectorAll('#grid .card[data-path]'))),
    endExternal,
    isPlaying: () => !audio.paused,
    currentPath: () => (S.cur ? S.cur.path : ''),
    toggle,
    playPath,
    pause: () => { try { audio.pause(); } catch { /* ignore */ } },
    coverFor: (p) => {
      const trk = S.tracks.find((x) => x.path === p);
      const en = enrichCache.get(p);
      return (trk && trk.art) || (en && en.art) || '';
    },
    /* 卡片浏览的音乐卡也跟随当前歌词，做一行 Folia 式字幕 */
    parseLyrics: (text) => {
      const out = [];
      try {
        const L = parseLrc(text);
        L.lines.forEach((l) => { if (l && l.text && l.t != null) out.push({ t: l.t, text: l.text }); });
      } catch { /* ignore */ }
      return out;
    }
  };

  /* mu-watchdog-global：boot 里若有 await 卡住，也不影响这里给音频卡补封面/歌名。
     低频扫描「还没被 decorate 处理过的音频卡」，命中才干活，空转成本极低。 */
  setInterval(() => {
    try {
      const miss = document.querySelectorAll('#grid .card[data-path]:not(.mu-card)');
      if (!miss.length) return;
      const audio = Array.from(miss).filter((c) => AUDIO_EXT.has(extOf(c.dataset.path)));
      if (audio.length) scheduleDecorate(audio.slice(0, 200));
    } catch { /* ignore */ }
  }, 1200);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
