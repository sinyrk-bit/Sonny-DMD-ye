const socket = io();
let state = null;
let lastNoticeId = null;
let oracleModalOpen = false;
let interactionModalOpen = false;

const q = s => document.querySelector(s);
const suitLabel = {
  sword:'Schwert', map:'Karte', key:'Schlüssel', chest:'Truhe', cannon:'Kanone',
  anchor:'Anker', hook:'Haken', oracle:'Orakel', kraken:'Kraken', mermaid:'Meerjungfrau', special:'Spezial'
};
const artPath = suit => '/assets/cards/' + suit + '.png';
const BANK_GRID = [
  ['sword', 'cannon', 'oracle', 'key', 'mermaid'],
  ['hook', 'kraken', 'map', 'chest', 'anchor']
];
const BANK_ORDER = BANK_GRID.flat();
let previousState = null;
let deckDrawQueued = false;

function miniCard(card, options = {}) {
  const { large = false, hoverLoss = null, extraClass = '', dataAttrs = '' } = options;
  const classes = ['mini', large ? 'largeMini' : '', extraClass].filter(Boolean).join(' ');
  const title = `${suitLabel[card.suit]} ${card.value}${hoverLoss !== null ? ` • Gegner verliert ${hoverLoss} Punkt${hoverLoss === 1 ? '' : 'e'}` : ''}`;
  return `<div class="${classes}" data-cardid="${card.id}" data-suit="${card.suit}" title="${title}" style="background-image:url(${artPath(card.suit)})" ${dataAttrs}><span class="miniValue">${card.value}</span></div>`;
}

function cardHTML(card, extra = '') {
  return `
    <div class="card dramaticCard" data-cardid="${card.id}" data-suit="${card.suit}" ${extra}>
      <img class="cardBgImg" src="${artPath(card.suit)}" alt="${suitLabel[card.suit]}">
      <div class="cardOverlay">
        <div class="cardTop compactTop"><span class="cardValue">${card.value}</span></div>
        <div class="cardBottom">${suitLabel[card.suit]}</div>
      </div>
    </div>`;
}

function traitCardHTML(trait, action = '') {
  if (!trait) return '';
  return `
    <div class="traitCard" ${action}>
      <div class="traitMetaWrap">
        <img class="traitImg" src="${trait.image}" alt="${trait.name}">
        <div class="traitMeta">
          <div class="traitName">${trait.name}</div>
          <div class="traitSuit">${trait.suit ? (suitLabel[trait.suit] || trait.suit) : 'Spezial'}</div>
          <div class="traitDesc">${trait.description}</div>
        </div>
      </div>
    </div>`;
}

function setInvite(id) {
  const url = window.location.origin + '/?room=' + id;
  q('#inviteBox').innerHTML = `Einladungslink: <a href="${url}" target="_blank">${url}</a>`;
}

function showToast(text) {
  if (!text) return;
  const el = q('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 4200);
}

function renderDiscard() {
  q('#discardCount').textContent = state.discardCount;
}


function calculatePlayerScore(player, bankOverride = null) {
  const bank = bankOverride || player.bank || {};
  let total = 0;
  for (const suit of Object.keys(suitLabel)) {
    const pile = bank[suit] || [];
    if (!pile.length) continue;
    const top = pile[pile.length - 1];
    let val = top.value;
    if (player.trait?.id === 'golden_scales' && suit === 'mermaid') val += 5;
    total += val;
  }
  return total;
}

function getOpponentLoss(player, suit) {
  const pile = (player.bank && player.bank[suit]) || [];
  if (!pile.length) return 0;
  const bankCopy = {};
  for (const key of Object.keys(player.bank || {})) bankCopy[key] = [...(player.bank[key] || [])];
  bankCopy[suit] = bankCopy[suit].slice(0, -1);
  return Math.max(0, calculatePlayerScore(player, player.bank) - calculatePlayerScore(player, bankCopy));
}

function getLossByOwnerAndSuit(ownerId, suit) {
  const player = state?.players?.find(p => p.id === ownerId);
  return player ? getOpponentLoss(player, suit) : 0;
}

function popupOwnerLabel(ownerName, loss) {
  const lossHtml = loss > 0 ? `<span class="lossPill">-${loss}</span>` : '';
  return `<div class="popupChoiceOwner"><span>${ownerName}</span>${lossHtml}</div>`;
}

function getMePlayer() {
  return state?.players?.find(p => p.id === state.you) || null;
}

function renderVisibleBankCards(player, options = {}) {
  const { large = false, includeLoss = false, ownerId = '', max = null, extraClass = '' } = options;
  let cards = BANK_ORDER.map(suit => (player.bankTop || {})[suit]).filter(Boolean);
  if (typeof max === 'number') cards = cards.slice(0, max);
  return cards.length
    ? cards.map(card => miniCard(card, { large, hoverLoss: includeLoss ? getOpponentLoss(player, card.suit) : null, extraClass, dataAttrs: ownerId ? `data-owner="${ownerId}"` : '' })).join('')
    : '<div class="small muted">Noch keine Karten</div>';
}

function renderOwnTacticalPanel() {
  const me = getMePlayer();
  if (!me) return '';
  return `
    <div class="tacticalPanelBlock tacticalOwnerGroup">
      <div class="tacticalOpponentTop">
        <img class="avatar smallAvatar" src="${me.avatar}" alt="${me.name}">
        <div>
          <div class="name">${me.name}</div>
          <div class="small">${me.score} Punkte • ${me.bankTotalCards || 0} Karten</div>
        </div>
      </div>
      <div class="modalPlayAreaTitle subPanelTitle">Deine sichtbaren Bankkarten</div>
      <div class="bankPreview opponentBankPreview tacticalPreviewBank tacticalOwnBank">${renderVisibleBankCards(me, { large: true, ownerId: me.id })}</div>
      ${me.trait ? `<div class="modalPlayAreaTitle subPanelTitle">Dein Trait</div><div class="small">${me.trait.name}</div>` : ''}
    </div>`;
}

function renderOpponentPanels(options = {}) {
  const { highlightChoices = [], selectableAction = '', includeEmpty = true, includeLoss = true } = options;
  const optionMap = new Map();
  highlightChoices.forEach(choice => {
    if (!optionMap.has(choice.ownerId)) optionMap.set(choice.ownerId, []);
    optionMap.get(choice.ownerId).push(choice);
  });

  const others = (state?.players || []).filter(p => p.id !== state.you);
  if (!others.length) return '';
  return others.map(player => {
    const selectable = (optionMap.get(player.id) || []).map(choice => {
      const loss = includeLoss ? getLossByOwnerAndSuit(choice.ownerId, choice.suit) : 0;
      return `
        <button class="tacticalSelectCard" data-action="${selectableAction}" data-owner="${choice.ownerId}" data-suit="${choice.suit}">
          ${cardHTML(choice.card)}
          <span class="tacticalSelectMeta">${loss > 0 ? `-${loss} Punkte` : suitLabel[choice.suit]}</span>
        </button>`;
    }).join('');

    const visible = renderVisibleBankCards(player, { large: true, includeLoss, ownerId: player.id });
    if (!includeEmpty && !selectable && visible.includes('Noch keine Karten')) return '';
    return `
      <div class="tacticalOpponentCard tacticalOwnerGroup">
        <div class="tacticalOpponentTop">
          <img class="avatar smallAvatar" src="${player.avatar}" alt="${player.name}">
          <div>
            <div class="name">${player.name}</div>
            <div class="small">${player.score} Punkte • ${player.bankTotalCards || 0} Karten</div>
          </div>
        </div>
        <div class="modalPlayAreaTitle subPanelTitle">Sichtbare Karten</div>
        <div class="bankPreview opponentBankPreview tacticalPreviewBank">${visible}</div>
        ${selectable ? `<div class="modalPlayAreaTitle subPanelTitle">Direkt wählbar</div><div class="tacticalSelectRow">${selectable}</div>` : ''}
      </div>`;
  }).join('');
}

function wrapOverlayLayout(centerHtml, options = {}) {
  const { opponentChoices = [], selectableAction = '', includePlayArea = true } = options;
  const left = renderOwnTacticalPanel();
  const right = `<div class="tacticalPanelBlock"><div class="modalPlayAreaTitle">Spielerübersicht</div><div class="tacticalOpponentGrid stackedOpponentGrid">${renderOpponentPanels({ highlightChoices: opponentChoices, selectableAction, includeEmpty: true })}</div></div>`;
  const ownPlayArea = includePlayArea ? currentPlayAreaPreviewHTML() : '';
  return `
    <div class="overlayTacticalLayout">
      <aside class="overlayTacticalSide leftSide">${left}</aside>
      <section class="overlayTacticalCenter">${ownPlayArea}${centerHtml || ''}</section>
      <aside class="overlayTacticalSide rightSide">${right}</aside>
    </div>`;
}

function renderOpponentTacticalPreview() {
  const html = renderOpponentPanels({ includeEmpty: true });
  if (!html) return '';
  return `
    <div class="modalTacticalSection">
      <div class="modalPlayAreaTitle">Gegnerische sichtbare Karten</div>
      <div class="tacticalOpponentGrid stackedOpponentGrid">${html}</div>
    </div>`;
}


function renderPlundererChoices(options = [], bonusCount = 0) {
  const opponents = options
    .map(option => (state?.players || []).find(player => player.id === option.id) || option)
    .filter(Boolean);

  if (!opponents.length) return '';

  const cardsHtml = opponents.map(player => `
      <button class="choiceBtn plundererChoiceBtn" data-action="plunderer" data-player="${player.id}">
        <div class="plundererChoiceHeader">
          <div class="plundererChoiceIdentity">
            <img class="avatar smallAvatar" src="${player.avatar}" alt="${player.name}">
            <div>
              <div class="name">${player.name}</div>
              <div class="small">${player.score || 0} Punkte • ${player.bankTotalCards || 0} Karten</div>
            </div>
          </div>
          <div class="plundererChoiceBadge">-${bonusCount}</div>
        </div>
        <div class="bankPreview opponentBankPreview tacticalPreviewBank">${renderVisibleBankCards(player, { large: true, includeLoss: true, ownerId: player.id })}</div>
      </button>`).join('');

  return `
    <div class="modalTacticalSection noTopBorder">
      <div class="modalPlayAreaTitle">Wähle, wen du plünderst</div>
      <div class="simpleChoiceList plundererChoiceList">${cardsHtml}</div>
    </div>`;
}


function renderOwnBankGrid(player) {
  return BANK_GRID.map(row => row.map(suit => {
    const cards = player.bank?.[suit] || [];
    const cardHtml = cards.length
      ? cards.map(card => miniCard(card, { large: true })).join('')
      : '<div class="emptyDash">—</div>';
    const label = suitLabel[suit];
    return `<div class="bankStack ${cards.length ? '' : 'empty'}"><h4 title="${label}">${label}</h4><div class="stackCards ownBankCards">${cardHtml}</div></div>`;
  }).join('')).join('');
}

function renderArenaDeck() {
  const deckCountEl = q('#arenaDeckCount');
  const deckBtn = q('#arenaDeckBtn');
  if (!deckCountEl || !deckBtn || !state) return;
  deckCountEl.textContent = state.deckCount;
  const current = state.players?.[state.turn];
  const isMyTurn = current && current.id === state.you;
  const canDraw = !!(isMyTurn && state.state === 'live' && (!state.pending || state.pending.type === 'kraken') && !oracleModalOpen && !interactionModalOpen && state.deckCount > 0);
  deckBtn.disabled = !canDraw;
  deckBtn.classList.toggle('clickable', canDraw);
  if (deckDrawQueued) {
    deckBtn.classList.remove('drawing');
    void deckBtn.offsetWidth;
    deckBtn.classList.add('drawing');
    setTimeout(() => deckBtn.classList.remove('drawing'), 520);
    deckDrawQueued = false;
  }
}

function animateCardsToDiscard(cards) {
  const fxLayer = q('#fxLayer');
  const discardTarget = document.querySelector('.discardStackIcon');
  const arena = q('.arena');
  if (!fxLayer || !discardTarget || !arena || !cards?.length) return;
  const targetRect = discardTarget.getBoundingClientRect();
  const arenaRect = arena.getBoundingClientRect();
  cards.forEach((card, idx) => {
    const ghost = document.createElement('div');
    ghost.className = 'fxCard swushCard';
    ghost.innerHTML = cardHTML(card);
    fxLayer.appendChild(ghost);
    const startX = arenaRect.left + arenaRect.width / 2 - 45 + idx * 8;
    const startY = arenaRect.top + 30 + idx * 6;
    const endX = targetRect.left + targetRect.width / 2 - 28;
    const endY = targetRect.top + targetRect.height / 2 - 38;
    ghost.style.left = `${startX}px`;
    ghost.style.top = `${startY}px`;
    requestAnimationFrame(() => {
      ghost.style.transform = `translate(${endX - startX}px, ${endY - startY}px) scale(.34) rotate(${idx % 2 === 0 ? 10 : -10}deg)`;
      ghost.style.opacity = '0';
    });
    setTimeout(() => ghost.remove(), 760);
  });
}

function spawnFxBurst(x, y, variant = 'impact') {
  const fxLayer = q('#fxLayer');
  if (!fxLayer) return;
  const burst = document.createElement('div');
  burst.className = `fxBurst ${variant}`;
  burst.style.left = `${x}px`;
  burst.style.top = `${y}px`;
  fxLayer.appendChild(burst);
  setTimeout(() => burst.remove(), 620);
}

function animateGhostCard(card, fromRect, toRect, className = '') {
  const fxLayer = q('#fxLayer');
  if (!fxLayer || !fromRect || !toRect || !card) return;
  const ghost = document.createElement('div');
  ghost.className = `fxCard heavyFx ${className}`.trim();
  ghost.innerHTML = cardHTML(card);
  fxLayer.appendChild(ghost);
  const startX = fromRect.left + fromRect.width / 2 - 45;
  const startY = fromRect.top + fromRect.height / 2 - 64;
  const endX = toRect.left + toRect.width / 2 - 45;
  const endY = toRect.top + toRect.height / 2 - 64;
  ghost.style.left = `${startX}px`;
  ghost.style.top = `${startY}px`;
  ghost.style.transform = 'scale(.82) rotate(-8deg)';
  spawnFxBurst(startX + 45, startY + 64, 'spawn');
  requestAnimationFrame(() => {
    ghost.style.transform = `translate(${endX - startX}px, ${endY - startY}px) scale(1.02) rotate(0deg)`;
  });
  setTimeout(() => spawnFxBurst(endX + 45, endY + 64, 'impact'), 420);
  setTimeout(() => ghost.remove(), 920);
}

function getCardRect(selector) {
  return document.querySelector(selector)?.getBoundingClientRect() || null;
}

function animateDrawToPlay(newCard) {
  const fromRect = q('#arenaDeckBtn')?.getBoundingClientRect();
  const toRect = getCardRect(`#playArea .card[data-cardid="${newCard.id}"]`) || q('#playArea')?.getBoundingClientRect();
  animateGhostCard(newCard, fromRect, toRect, 'drawFlight');
}

function animateBankCards(cards) {
  const toRect = q('#mePanel')?.getBoundingClientRect();
  const fromBase = q('#playArea')?.getBoundingClientRect();
  if (!toRect || !fromBase) return;
  cards.forEach((card, idx) => {
    const fromRect = getCardRect(`#playArea .card[data-cardid="${card.id}"]`) || fromBase;
    setTimeout(() => animateGhostCard(card, fromRect, toRect, 'bankFlight'), idx * 90);
  });
}

function animateOverlayAction(node, mode = 'to-discard') {
  const cardNode = node?.matches('.card, .mini') ? node : node?.querySelector('.card, .mini');
  if (!cardNode) return;
  const cardId = cardNode.dataset.cardid;
  const suit = cardNode.dataset.suit;
  const card = findCardById(cardId) || (suit ? { id: cardId || `fx-${Date.now()}`, suit, value: Number(cardNode.querySelector('.cardValue,.miniValue')?.textContent || 0) || 0 } : null);
  const fromRect = cardNode.getBoundingClientRect();
  const targets = {
    'to-discard': document.querySelector('.discardStackIcon')?.getBoundingClientRect(),
    'to-me': q('#mePanel')?.getBoundingClientRect(),
    'to-play': q('#playArea')?.getBoundingClientRect(),
  };
  const toRect = targets[mode];
  animateGhostCard(card, fromRect, toRect, mode === 'to-discard' ? 'discardFlight' : mode === 'to-me' ? 'stealFlight' : 'summonFlight');
}

function findCardById(cardId) {
  if (!state || !cardId) return null;
  const pools = [state.playArea, ...(state.players || []).map(p => Object.values(p.bank || {}).flat())].flat();
  return pools.find(card => card?.id === cardId) || null;
}

function animateStateTransition(prev, next) {
  if (!prev || !next) return;

  const prevIds = new Set((prev.playArea || []).map(c => c.id));
  const newCards = (next.playArea || []).filter(c => !prevIds.has(c.id));
  newCards.forEach((card, idx) => setTimeout(() => animateDrawToPlay(card), idx * 90));

  const prevMe = prev.players?.find(p => p.id === prev.you);
  const nextMe = next.players?.find(p => p.id === next.you);
  if (prev.playArea?.length && !next.playArea?.length && nextMe && prevMe && nextMe.bankTotalCards > prevMe.bankTotalCards) {
    animateBankCards(prev.playArea);
  }

  if (prev.playArea?.length && !next.playArea?.length && next.discardCount > prev.discardCount) {
    animateCardsToDiscard(prev.playArea);
  }
}


function renderPlayers() {
  const me = state.players.find(p => p.id === state.you);
  const others = state.players.filter(p => p.id !== state.you);

  q('#opponents').innerHTML = others.map(p => {
    const topCards = BANK_ORDER
      .map(suit => (p.bankTop || {})[suit])
      .filter(Boolean)
      .map(c => miniCard(c, { hoverLoss: getOpponentLoss(p, c.suit), dataAttrs: `data-owner="${p.id}"` }))
      .join('');
    return `
      <div class="playerCard ${p.index === state.turn && state.state === 'live' ? 'active' : ''}">
        <div class="playerTop">
          <img class="avatar" src="${p.avatar}">
          <div>
            <div class="name">${p.index === state.turn && state.state === 'live' ? '👉 ' : ''}${p.name}</div>
            <div class="small">${p.connected ? 'Verbunden' : 'Offline'}</div>
          </div>
          <div class="score">${p.score}</div>
        </div>
        <div class="bankPreview opponentBankPreview">${topCards || '<div class="small muted">Noch keine Karten</div>'}</div>
      </div>`;
  }).join('');

  if (!me) {
    q('#mePanel').innerHTML = '<div class="small">Du bist noch keinem Raum beigetreten.</div>';
    return;
  }

  q('#mePanel').innerHTML = `
    <div class="meHeader">
      <img class="avatar" src="${me.avatar}">
      <div>
        <div class="meName">${me.index === state.turn && state.state === 'live' ? '👉 ' : ''}${me.name}</div>
        <div class="small">Deine Bank • ${me.bankTotalCards} Karten</div>
      </div>
      <button class="tinyBtn" id="openAvatarBtnInline">Avatar</button>
      <div class="meScore">${me.score} Punkte</div>
    </div>
    ${me.trait ? `<div class="trait meTrait inlineTrait"><img src="${me.trait.image}" class="traitThumb" alt="${me.trait.name}"><div><b>${me.trait.name}</b><br>${me.trait.description}</div></div>` : `<div class="trait meTrait noTraitState"><div><b>Kein Trait</b><br>Noch kein Trait gewählt.</div></div>`}
    <div class="myBanks fixedBankGrid">${renderOwnBankGrid(me)}</div>`;
}

function openInteractionModal(title, hint, innerHtml, buttonHtml = '', closable = false, includePlayArea = true, overlayOptions = {}) {
  interactionModalOpen = true;
  q('#interactionTitle').textContent = title;
  q('#interactionHint').textContent = hint || '';
  q('#interactionChoices').innerHTML = wrapOverlayLayout(innerHtml || '', { ...overlayOptions, includePlayArea });
  q('#interactionButtons').innerHTML = buttonHtml || '';
  q('#interactionCloseBtn').style.display = closable ? 'inline-flex' : 'none';
  q('#interactionOverlay').classList.add('show');
}

function closeInteractionModal() {
  interactionModalOpen = false;
  q('#interactionOverlay').classList.remove('show');
  q('#interactionChoices').innerHTML = '';
  q('#interactionButtons').innerHTML = '';
}

function currentPlayAreaPreviewHTML() {
  return `
    <div class="modalPlayArea ${state?.playArea?.length ? '' : 'emptyPanel'}">
      <div class="modalPlayAreaTitle">Aktive Auslage</div>
      <div class="choiceGrid popupChoiceGrid modalPlayAreaCards compactAreaCards">
        ${state?.playArea?.length ? state.playArea.map(c => cardHTML(c)).join('') : '<div class="small muted">Noch keine Karten in der Auslage</div>'}
      </div>
    </div>`;
}

function renderChoices() {
  let pendingText = 'Ziehe Karten, aber buste nicht.';
  const p = state.pending;

  if (!p) {
    closeInteractionModal();
    if (state.forcedAddsRemaining > 0) pendingText = `Kraken aktiv: noch ${state.forcedAddsRemaining} zusätzliche Karte(n).`;
    q('#pendingInfo').innerHTML = pendingText;
    return;
  }

  if (p.type === 'oracleDecision') {
    pendingText = 'Orakel aktiv: Triff deine Entscheidung im Popup.';
    closeInteractionModal();
  }
  if (p.type === 'kraken') {
    pendingText = `Kraken aktiv: noch ${p.remaining} zusätzliche Karte(n) in die Auslage bringen.`;
    closeInteractionModal();
  }
  if (p.type === 'mapChoice') {
    pendingText = 'Karte: Wähle 1 Karte aus dem Ablagestapel.';
    openInteractionModal('Ablagestapel', pendingText, `<div class="modalPlayArea"><div class="modalPlayAreaTitle">Karten aus dem Ablagestapel</div><div class="choiceGrid popupChoiceGrid centeredChoiceGrid">${(p.options || []).map(c => cardHTML(c, `data-action="map" data-card="${c.id}"`)).join('')}</div></div>`);
  }
  if (p.type === 'hookChoice') {
    pendingText = `Haken: Wähle ${p.picksLeft} oberste Karte(n) aus deiner Bank.`;
    openInteractionModal('Haken', pendingText, `<div class="modalPlayArea"><div class="modalPlayAreaTitle">Wählbare Karten aus deiner Bank</div><div class="choiceGrid popupChoiceGrid centeredChoiceGrid">${(p.options || []).map(c => cardHTML(c, `data-action="hook" data-suit="${c.suit}"`)).join('')}</div></div>`);
  }
  if (p.type === 'cannonChoice') {
    pendingText = p.selfOnly ? 'Fehlzündung: Wähle 1 oberste Karte aus deiner eigenen Bank.' : 'Kanone: Wähle 1 gegnerische oberste Karte.';
    openInteractionModal('Kanone', pendingText, `<div class="modalPlayArea"><div class="modalPlayAreaTitle">Zielauswahl nach Gegner</div><div class="tacticalOpponentGrid stackedOpponentGrid">${renderOpponentPanels({ highlightChoices: p.options || [], selectableAction: 'cannon', includeEmpty: false })}</div></div>`, '', false, true, { opponentChoices: p.options || [], selectableAction: 'cannon' });
  }
  if (p.type === 'swordChoice') {
    pendingText = 'Schwert: Wähle 1 gegnerische oberste Karte zum Stehlen.';
    openInteractionModal('Schwert', pendingText, `<div class="modalPlayArea"><div class="modalPlayAreaTitle">Stehlbare Karten nach Gegner</div><div class="tacticalOpponentGrid stackedOpponentGrid">${renderOpponentPanels({ highlightChoices: p.options || [], selectableAction: 'sword', includeEmpty: false })}</div></div>`, '', false, true, { opponentChoices: p.options || [], selectableAction: 'sword' });
  }
  if (p.type === 'mermaidChoice') {
    pendingText = 'Meerjungfrau: Wähle 1 Karte in der Auslage zum erneuten Aktivieren.';
    const mermaidChoices = `<div class="modalTacticalSection"><div class="modalPlayAreaTitle">Wählbare Karten</div><div class="choiceGrid popupChoiceGrid mermaidChoiceGrid">${(p.options || []).map(c => cardHTML(c, `data-action="mermaid" data-card="${c.id}"`)).join('')}</div></div>`;
    openInteractionModal('Meerjungfrau', pendingText, mermaidChoices);
  }
  if (p.type === 'plundererChoice') {
    pendingText = `Plünderer: Wähle einen Gegner für ${p.bonusCount} Bonuskarte(n).`;
    openInteractionModal('Plünderer', pendingText, renderPlundererChoices(p.options || [], p.bonusCount || 0));
  }

  q('#pendingInfo').innerHTML = pendingText;
}

function renderTraitOverlay() {
  q('#traitGrid').innerHTML = state.players.map(p => `
    <div class="traitPlayerPanel">
      <div class="playerTop"><img class="avatar" src="${p.avatar}"><div><div class="name">${p.name}</div><div class="small">${p.score} Punkte</div></div></div>
      ${p.trait ? traitCardHTML(p.trait) : '<div class="notice">Noch kein Trait gewählt.</div>'}
    </div>`).join('');
}

function renderTraitPick() {
  const choices = state.traitChoices || [];
  q('#pickTraitOverlay').classList.toggle('show', state.state === 'trait_select' && choices.length > 0);
  q('#traitPickGrid').innerHTML = choices.map(t => traitCardHTML(t, `data-action="choose-trait" data-trait="${t.id}"`)).join('');
}

function renderDavyPick() {
  const isOpen = state.pending?.type === 'davyTargetChoice';
  q('#davyOverlay').classList.toggle('show', !!isOpen);
  q('#davyList').innerHTML = isOpen ? state.pending.options.map(p => `<button class="choiceBtn" data-action="davy" data-player="${p.id}"><img class="avatar smallAvatar" src="${p.avatar}"> ${p.name}</button>`).join('') : '';
}

function render() {
  if (!state) return;
  q('#roomId').textContent = state.id || '-';
  q('#status').textContent = state.state === 'lobby' ? 'Lobby' : state.state === 'trait_select' ? 'Traits wählen' : state.state === 'live' ? 'Läuft' : 'Beendet';
  const prev = previousState;
  q('#deckCount') && (q('#deckCount').textContent = state.deckCount);
  q('#rulesetLabel').textContent = state.settings?.ruleset === 'mermaid' ? 'Meerjungfrau' : 'Original';
  q('#traitPoolLabel').textContent = 'Offiziell';
  renderDiscard();
  if (state.id) setInvite(state.id);

  q('#rulesetSelect').value = state.settings?.ruleset || 'classic';
  q('#traitPoolSelect').value = 'official';

  renderPlayers();
  q('#playArea').innerHTML = state.playArea.map(c => cardHTML(c)).join('');
  q('#playArea').dataset.count = state.playArea.length;
  renderArenaDeck();
  q('#chat').innerHTML = state.chat.map(m => `<p class="chatMsg"><b>${m.name}:</b> ${m.text}</p>`).join('');
  q('#log').innerHTML = state.log.map(m => `<p class="logMsg">${m}</p>`).join('');
  q('#chat').scrollTop = q('#chat').scrollHeight;
  q('#log').scrollTop = q('#log').scrollHeight;
  renderChoices();
  renderTraitOverlay();
  renderTraitPick();
  renderDavyPick();

  const me = state.players.find(p => p.id === state.you);
  if (me) q('#name').value = me.name;

  const isHost = state.hostSocketId === state.you;
  const current = state.players[state.turn];
  const isMyTurn = current && current.id === state.you;
  q('#startBtn').disabled = !(isHost && (state.state === 'lobby' || state.state === 'ended') && state.players.length >= 2);
  q('#newGameBtn').style.display = state.state === 'ended' && isHost ? 'inline-flex' : 'none';
  if (q('#endRulesetSelect')) q('#endRulesetSelect').value = state.settings?.ruleset || 'classic';
  const mustResolveNonKraken = !!(state.pending && state.pending.type !== 'kraken');
  q('#drawBtn').disabled = !(isMyTurn && state.state === 'live' && !mustResolveNonKraken && !oracleModalOpen && !interactionModalOpen);
  q('#bankBtn').disabled = !(isMyTurn && state.state === 'live' && state.playArea.length > 0 && (!state.pending || !state.pending.required) && (state.forcedAddsRemaining || 0) === 0 && !oracleModalOpen && !interactionModalOpen);
  q('#rulesetSelect').disabled = !(isHost && state.state === 'lobby');
  q('#traitPoolSelect').disabled = true;
  renderArenaDeck();
  document.body.classList.toggle('setupOnly', !state.id || state.state === 'lobby');
  document.body.classList.toggle('ingameView', !!state.id && state.state !== 'lobby');
  const avatarBtn = q('#openAvatarBtnInline');
  if (avatarBtn) avatarBtn.onclick = () => q('#avatarOverlay').classList.add('show');
  renderAvatarPicker();

  const latestNotice = state.notifications?.[state.notifications.length - 1];
  if (latestNotice && latestNotice.id !== lastNoticeId) {
    lastNoticeId = latestNotice.id;
    showToast(latestNotice.text);
  }

  q('#winScreen').classList.toggle('show', state.state === 'ended' && !!state.winner);
  if (state.state === 'ended' && state.winner) {
    q('#winnerName').textContent = state.winner.name;
    q('#winnerScore').textContent = state.winner.score;
    q('#rank').innerHTML = state.winnerTable.map((r, i) => `<div class="rankRow"><span>#${i + 1} ${r.name}</span><b>${r.score} Punkte</b></div>`).join('');
  }
  animateStateTransition(prev, state);
  previousState = JSON.parse(JSON.stringify(state));
}

function renderAvatarPicker() {
  const options = state?.avatarOptions || [];
  const me = state?.players?.find(p => p.id === state.you);
  q('#avatarGrid').innerHTML = options.map(o => `
    <button class="avatarChoice ${me?.avatar === o.avatar ? 'active' : ''}" data-action="avatar" data-avatar="${o.key}">
      <img src="${o.avatar}" alt="${o.key}">
      <span>${o.key}</span>
    </button>`).join('');
}

function showOraclePopup(cards) {
  oracleModalOpen = true;
  q('#oracleCards').innerHTML = `
    <div class="overlayTacticalLayout oracleLayout">
      <aside class="overlayTacticalSide leftSide">${renderOwnTacticalPanel()}</aside>
      <section class="overlayTacticalCenter">
        <div class="modalPlayArea">
          <div class="modalPlayAreaTitle">Die nächsten Karten</div>
          <div class="oracleCards centeredChoiceGrid">${cards.map(cardHTML).join('')}</div>
        </div>
      </section>
      <aside class="overlayTacticalSide rightSide"><div class="tacticalPanelBlock"><div class="modalPlayAreaTitle">Alle Spieler</div><div class="tacticalOpponentGrid stackedOpponentGrid">${renderOpponentPanels({ includeEmpty: true })}</div></div></aside>
    </div>`;
  q('#oracleOverlay').classList.add('show');
  render();
}


function closeOraclePopup() {
  oracleModalOpen = false;
  q('#oracleOverlay').classList.remove('show');
  q('#oracleCards').innerHTML = '';
  render();
}

function getName() { return q('#name').value.trim() || 'Pirate'; }

q('#createBtn').onclick = () => socket.emit('createRoom', { name: getName() });
q('#joinBtn').onclick = () => socket.emit('joinRoom', { roomId: q('#roomCode').value.trim().toUpperCase(), name: getName() });
q('#renameBtn').onclick = () => socket.emit('renamePlayer', { name: getName() });
q('#startBtn').onclick = () => socket.emit(state?.state === 'ended' ? 'restartGame' : 'startGame');
q('#newGameBtn').onclick = () => socket.emit('restartGame', { ruleset: q('#endRulesetSelect')?.value || state?.settings?.ruleset || 'classic' });
q('#drawBtn').onclick = () => { deckDrawQueued = true; q('#sDraw').play().catch(() => {}); socket.emit('drawCard'); };
q('#arenaDeckBtn').onclick = () => { if (q('#arenaDeckBtn').disabled) return; deckDrawQueued = true; q('#sDraw').play().catch(() => {}); socket.emit('drawCard'); };
q('#bankBtn').onclick = () => { q('#sBank').play().catch(() => {}); if (state?.playArea?.length) animateBankCards(state.playArea); socket.emit('bankCards'); };
q('#sendChatBtn').onclick = () => {
  const text = q('#chatInput').value.trim();
  if (!text) return;
  socket.emit('chat', { text });
  q('#chatInput').value = '';
};
q('#showTraitsBtn').onclick = () => q('#traitOverlay').classList.add('show');
q('#closeTraitOverlay').onclick = () => q('#traitOverlay').classList.remove('show');
q('#closeTraitOverlayBottom').onclick = () => q('#traitOverlay').classList.remove('show');
q('#interactionCloseBtn').onclick = () => closeInteractionModal();
q('#openAvatarBtn').onclick = () => q('#avatarOverlay').classList.add('show');
q('#closeAvatarOverlay').onclick = () => q('#avatarOverlay').classList.remove('show');
q('#rulesetSelect').onchange = () => socket.emit('updateSettings', { ruleset: q('#rulesetSelect').value, traitPool: 'official' });
q('#traitPoolSelect').onchange = () => socket.emit('updateSettings', { ruleset: q('#rulesetSelect').value, traitPool: 'official' });
q('#oracleContinueBtn').onclick = () => { closeOraclePopup(); socket.emit('oracleContinue'); };
q('#oracleBankBtn').onclick = () => { closeOraclePopup(); socket.emit('oracleBank'); };
q('#chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') q('#sendChatBtn').click(); });
q('#name').addEventListener('keydown', e => { if (e.key === 'Enter') q('#renameBtn').click(); });

document.addEventListener('click', e => {
  const node = e.target.closest('[data-action]');
  if (!node) return;
  const action = node.dataset.action;
  if (action === 'map') { animateOverlayAction(node, 'to-play'); closeInteractionModal(); socket.emit('chooseMap', { cardId: node.dataset.card }); }
  if (action === 'hook') { animateOverlayAction(node, 'to-play'); closeInteractionModal(); socket.emit('chooseHook', { suit: node.dataset.suit }); }
  if (action === 'cannon') { animateOverlayAction(node, 'to-discard'); closeInteractionModal(); socket.emit('chooseCannon', { ownerId: node.dataset.owner, suit: node.dataset.suit }); }
  if (action === 'sword') { animateOverlayAction(node, 'to-me'); closeInteractionModal(); socket.emit('chooseSword', { ownerId: node.dataset.owner, suit: node.dataset.suit }); }
  if (action === 'mermaid') { animateOverlayAction(node, 'to-play'); closeInteractionModal(); socket.emit('chooseMermaid', { cardId: node.dataset.card }); }
  if (action === 'plunderer') { closeInteractionModal(); socket.emit('choosePlunderer', { playerId: node.dataset.player }); }
  if (action === 'choose-trait') socket.emit('chooseTrait', { traitId: node.dataset.trait });
  if (action === 'davy') socket.emit('chooseDavyTarget', { playerId: node.dataset.player });
  if (action === 'avatar') { socket.emit('setAvatar', { avatarKey: node.dataset.avatar }); q('#avatarOverlay').classList.remove('show'); }
});

socket.on('state', s => { state = s; render(); });
socket.on('oraclePopup', payload => showOraclePopup(payload.cards || []));
socket.on('errorMessage', msg => alert(msg));

const params = new URLSearchParams(location.search);
const roomFromUrl = params.get('room');
if (roomFromUrl) q('#roomCode').value = roomFromUrl.toUpperCase();