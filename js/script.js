"use strict";

import beginner from "../levels/beginner.json" with {type: "json"};
import intermediate from "../levels/intermediate.json" with {type: "json"};
import advanced from "../levels/advanced.json" with {type: "json"};

/* =====================================================================
   LEVELS  — '#' parede, '.' caminho, 'S' início, 'G' chegada
   dir: 0=direita 1=baixo 2=esquerda 3=cima
   ===================================================================== */

let LEVEL_SETS = {
  beginner: beginner.levels,
  intermediate: intermediate.levels,
  advanced: advanced.levels,
};
let currentDifficulty = "beginner";
let LEVELS = LEVEL_SETS[currentDifficulty];

const FINAL_MESSAGES = {
  beginner: "Você completou o modo iniciante e aprendeu a dar comandos em sequência: avançar e virar. Agora você já sabe montar um caminho do começo ao fim!",
  intermediate: "Você completou o modo intermediário e aprendeu a usar repetições e condições simples. Seus algoritmos já repetem ações e tomam decisões.",
  advanced: "Você completou o modo avançado e dominou expressões lógicas com E, OU e NÃO. Agora seus algoritmos avaliam combinações de condições antes de agir!",
};
const DIFFICULTY_NAMES = {
  beginner: "modo iniciante",
  intermediate: "modo intermediário",
  advanced: "modo avançado",
};

function setDifficulty(name){
  if (running || !LEVEL_SETS[name] || name === currentDifficulty) return;

  currentDifficulty = name;
  LEVELS = LEVEL_SETS[name];

  completed.clear();
  program = [];
  requiredBlocks = [];
  selZone = { id:null, arm:null };
  selBlock = null;
  selSlot = null;
  hasKey = false;
  steps = 0;
  hideModal();

  // loadLevel(0);
  restoreProgress();
  renderDifficulty();
}

function renderDifficulty(){
  document.querySelectorAll("#difficulty button").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.level === currentDifficulty);
    btn.disabled = running;
  });
}

document.querySelectorAll("#difficulty button").forEach(btn => {
  btn.onclick = () => setDifficulty(btn.dataset.level);
});

let spinDir = null;
let spinCount = 0;

const BLOCK_NAMES = {
  move: "avançar", left: "vire à esquerda", right: "vire à direita", jump: "pular",
  repeat: "repetir até 🚩", repeatKey: "repetir até 🔑", repeatFor: "repetir x vezes",
  while: "enquanto", if: "se", ifelse: "se…senão", ifexpr: "se (expressão)", else: "senão",
};
const reqLabel = r => r.split(">").map(t => BLOCK_NAMES[t] ?? t).join(" ➜ ");

const DIRS = [[1,0],[0,1],[-1,0],[0,-1]];        // right, down, left, up
const LOCKED_GOAL_HTML = '<span class="flag">🚩</span><span class="lock">🔒</span>';
const CONDS = { front:"frente", left:"esquerda", right:"direita" };
const ELSE_PARENTS = ["ifexpr"];
const LOGIC_CONDS = [
  {
    pathFront: "existir caminho à frente",
    pathRight: "existir caminho à direita",
    pathLeft: "existir caminho à esquerda"
  },
  {
    fireFront: "existir fogo à frente",
    fireRight: "existir fogo à direita",
    fireLeft: "existir fogo à esquerda",
  },
  {
    holeFront: "existir buraco à frente",
    holeRight: "existir buraco à direita",
    holeLeft: "existir buraco à esquerda",
    landFront: "existir chão depois do buraco",
  }
];
const EXPR_TOKENS = ["cond", "and", "or", "not"];
const EXPR_LABEL = {
  cond: '<span class="tag">condição</span>',
  and: "E",
  or: "OU",
  not: "NÃO",
};


const CATEGORIES = [
  { title: "Movimentos", types: ["move", "left", "right", "jump"] },
  { title: "Repetições", types: ["repeat", "repeatKey", "repeatFor", "while"] },
  { title: "Condições",  types: ["if", "ifelse", "ifexpr", "else"] },
  { title: "Lógica",     types: EXPR_TOKENS },
];



/* =====================================================================
   STATE
   ===================================================================== */
let levelIndex = 0;
let program = [];          // árvore de blocos
let requiredBlocks = [];   // ex.: ["repeat"]
let nextId  = 1;
let selZone = { id:null, arm:null };   // id null = raiz
let selBlock = null;       // bloco "se" que está recebendo peças da expressão
let selSlot = null;
let running = false, abortFlag = false;
const completed = new Set();   // fases vencidas (para os pontinhos)

const SAVE_KEY = "panda-progresso";

function readProgress(){
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; }
  catch { return {}; }
}

function saveProgress(solved = false){
  const data = readProgress();
  data.difficulty = currentDifficulty;
  data.levels ??= {};
  const lv = data.levels[currentDifficulty] ??= {};
  lv.current = levelIndex;
  lv.done = [...completed];
  if (solved) (lv.solutions ??= {})[levelIndex] = program;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); }
  catch { /* armazenamento bloqueado: o jogo segue sem salvar */ }
}

function restoreProgress(){
  const saved = readProgress().levels?.[currentDifficulty];
  completed.clear();
  (saved?.done ?? []).forEach(i => completed.add(i));
  loadLevel(Math.min(saved?.current ?? 0, LEVELS.length - 1));
}

let grid, rows, cols, start, goal, panda, cellPx;
let goalLocked, key, hasKey = false;
const MAX_BREATH = 5;
let breath = MAX_BREATH;

const MAX_JUMP = 2;
let jumpCharge = MAX_JUMP;

/* =====================================================================
   HELPERS — árvore de blocos
   ===================================================================== */


function hydrate(spec){
  return (spec ?? []).map(s => {
    const b = newBlock(s.t);
    if (s.times !== undefined) b.times = s.times;
    if (s.cond) b.cond = s.cond;
    if (s.locked) b.locked = true;
    if (s.lockedTimes) b.lockedTimes = true;
    if (b.body && s.body) b.body = hydrate(s.body);
    if (b.elseBody && s.elseBody) b.elseBody = hydrate(s.elseBody);
    return b;
  });
}

function defaultZone(){
  let list = program, id = null;
  for (;;){
    const next = list.find(b => b.locked && b.body);
    if (!next) break;
    id = next.id; list = next.body;
  }
  return id === null ? { id:null, arm:null } : { id, arm:"body" };
}

function newBlock(type){
  const b = { id: nextId++, t:type };
  if (type === "repeat" || type === "repeatKey" || type === "repeatFor") b.body = [];
  if (type === "repeatFor") b.times = 4;
  if (type === "while"){ b.expr = null; b.body = []; }
  if (type === "if"){ b.cond = "front"; b.body = []; }
  if (type === "ifelse"){ b.cond = "front"; b.body = []; b.elseBody = []; }
  if (type === "ifexpr"){ b.expr = null; b.body = []; b.elseBody = []; b.hasElse = false; }
  return b;
}
function countBlocks(list){
  return list.reduce((a, b) => a + (b.locked ? 0 : 1) +
    (b.body ? countBlocks(b.body) : 0) +
    (b.elseBody ? countBlocks(b.elseBody) : 0), 0);
}
function findBlock(list, id){
  for (const b of list){
    if (b.id === id) return b;
    const r = (b.body && findBlock(b.body, id)) ||
              (b.elseBody && findBlock(b.elseBody, id));
    if (r) return r;
  }
  return null;
}
// localiza um bloco e a lista em que ele está
function locate(id, list = program){
  for (let i = 0; i < list.length; i++){
    if (list[i].id === id) return { list, index: i };
    for (const k of ["body", "elseBody"]){
      if (list[i][k]){
        const r = locate(id, list[i][k]);
        if (r) return r;
      }
    }
  }
  return null;
}

function removeBlock(list, id){
  for (let i = 0; i < list.length; i++){
    const b = list[i];

    if (b.id === id){
      if (b.locked) return false;

      const next = list[i + 1];
      const pairs = ELSE_PARENTS.includes(b.t) &&
                    next && next.t === "else";

      list.splice(i, pairs ? 2 : 1);
      return true;
    }

    if (b.body && removeBlock(b.body, id)) return true;

    if (b.elseBody && removeBlock(b.elseBody, id)) return true;
  }

  return false;
}

function targetList(){
  if (selZone.id === null) return program;
  const b = findBlock(program, selZone.id);
  if (!b){ selZone = { id:null, arm:null }; return program; }
  return selZone.arm === "else" ? b.elseBody : b.body;
}
function canInsertElse(list, index){
  const prev = list[index - 1];
  const next = list[index];
  return !!prev && ELSE_PARENTS.includes(prev.t) &&
         !(next && next.t === "else");
}
function clearResults(list){
  for (const b of list){
    delete b.lastResult;
    if (b.body) clearResults(b.body);
    if (b.elseBody) clearResults(b.elseBody);
  }
}

/* =====================================================================
   HELPERS — expressões
   ===================================================================== */
// primeiro espaço vazio dentro de uma expressão, da esquerda para a direita
function findEmpty(node){
  if (!node || node.t === "cond") return null;
  for (const k of ["a", "b"]){
    if (!(k in node)) continue;
    if (!node[k]) return { parent: node, key: k };
    const s = findEmpty(node[k]);
    if (s) return s;
  }
  return null;
}
// próximo espaço a preencher no bloco "se"
function currentTarget(block){
  if (selSlot && selSlot.block === block && !selSlot.parent[selSlot.key]) {
    return selSlot;
  }
  return firstEmptySlot(block);
}
function firstEmptySlot(block){
  if (!block.expr) return { parent: block, key: "expr" };
  return findEmpty(block.expr);
}
function evalExpr(n){
  if (!n) return false;
  switch (n.t){
    case "cond": return evaluateLogicCondition(n.key);
    case "not":  return !evalExpr(n.a);
    case "and":  return evalExpr(n.a) && evalExpr(n.b);
    case "or":   return evalExpr(n.a) || evalExpr(n.b);
  }
  return false;
}
function exprComplete(n){
  if (!n) return false;
  if (n.t === "cond") return true;
  if (n.t === "not") return exprComplete(n.a);
  return exprComplete(n.a) && exprComplete(n.b);
}
function programComplete(list){
  return list.every(b =>
    (!("expr" in b) || exprComplete(b.expr)) &&
    programComplete(b.body || []) &&
    programComplete(b.elseBody || []));
}

/* =====================================================================
   RENDER — palette
   ===================================================================== */
const $ = s => document.querySelector(s);

function blockLabel(type, condSel){
  switch (type){
    case "move":      return "avançar";
    case "left":      return 'vire à <span class="tag">esquerda ↺</span>';
    case "right":     return 'vire à <span class="tag">direita ↻</span>';
    case "repeat":    return "repetir até <span style='font-size:1rem'>🚩</span>";
    case "repeatKey": return "repetir até <span style='font-size:1rem'>🔑</span>";
    case "repeatFor": return 'repetir <span class="tag">x</span> vezes';
    case "while":     return 'enquanto <span class="slot">▢</span> faça';
    case "if":        return "se existir caminho à " + condSel + " faça";
    case "ifelse":    return "se existir caminho à " + condSel + " faça";
    case "ifexpr":    return 'se <span class="slot">▢</span> faça';
    case "jump":      return "pular ⤴";
  }
}


function paletteBlock(t) {
  const d = document.createElement("div");

  if (EXPR_TOKENS.includes(t)) {
    d.className = "blk tok e-" + t;
    d.innerHTML = EXPR_LABEL[t];
    d.title = "Toque para adicionar";
    d.onclick = () => addExpr(t);
  } else {
    d.className = "blk " + t;
    d.innerHTML = blockLabel(t, '<span class="tag">frente ▾</span>') +
      (t === "ifelse"
        ? '<div class="armlabel" style="margin:.15rem 0 0">…senão faça</div>' : "");
    d.onclick = () => addBlock(t);
  }
  return d;
}


function renderPalette(){
  const pal = LEVELS[levelIndex].blocks;
  const el = $("#palette");
  el.innerHTML = "";

  for (const { title, types } of CATEGORIES){
    const available = types.filter(t => pal.includes(t));
    if (available.length === 0) continue;

    const group = document.createElement("section");
    group.className = "palgroup";

    const h = document.createElement("h3");
    h.textContent = title;
    group.appendChild(h);

    for (const t of available) group.appendChild(paletteBlock(t));
    el.appendChild(group);
  }
}
function addBlock(type){
  if (running) return;
  const lim = LEVELS[levelIndex].limit;

  if (type === "else"){
    let list = targetList();
    let index = list.length;
    if (selZone.id !== null){
      const owner = findBlock(program, selZone.id);
      if (owner && owner.t === "ifexpr"){
        const loc = locate(owner.id);
        list = loc.list;
        index = loc.index + 1;
      }
    }
    if (!canInsertElse(list, index)){
      showModal("↩️", "Senão sem se",
        "O bloco senão precisa vir logo depois de um bloco se com condição.",
        "Ok", hideModal);
      return;
    }
    if (countBlocks(program) >= lim){
      const c = $("#counter");
      c.classList.remove("shake"); void c.offsetWidth; c.classList.add("shake");
      return;
    }
    list.splice(index, 0, newBlock("else"));
    renderProgram();
    return;
  }

  if (countBlocks(program) >= lim){
    const c = $("#counter");
    c.classList.remove("shake"); void c.offsetWidth; c.classList.add("shake");
    return;
  }

  const b = newBlock(type);
  targetList().push(b);
  if (type === "ifexpr"){
    selSlot = null;
    selBlock = b;
    selZone = { id:b.id, arm:"body" };
  } else if (type === "while"){
    selSlot = null;
    selBlock = b;
    selZone = { id:b.id, arm:"body" };
  } else if (b.body){
    selZone = { id:b.id, arm:"body" };
  }
  renderProgram();
}

function addExpr(t){
  if (running) return;
  if (!selBlock){
    showModal("👆", "Escolha um bloco se",
      "Toque no cabeçalho de um bloco se (ou num ▢ dele) antes de colocar peças.",
      "Ok", hideModal);
    return;
  }
  const slot = currentTarget(selBlock);
  if (!slot){
    showModal("✅", "Expressão completa",
      "Não há mais espaços vazios neste bloco. Use × numa peça para trocá-la.",
      "Ok", hideModal);
    return;
  }

  const lim = LEVELS[levelIndex].limit;
  if (countBlocks(program) >= lim){
    const c = $("#counter");
    c.classList.remove("shake"); void c.offsetWidth; c.classList.add("shake");
    return;
  }

  let node;
  if (t === "cond") node = { t, key: "pathFront" };
  else if (t === "not") node = { t, a: null };
  else node = { t, a: null, b: null };

  slot.parent[slot.key] = node;
  selSlot = null;
  renderProgram();
}

/* =====================================================================
   RENDER — área do programa
   ===================================================================== */

function timesInput(b){
  const s = document.createElement("input");
  s.type = "number";
  s.className = "cond";
  s.min = 1;
  s.max = 20;
  s.value = b.times;
  s.style.width = "3.5em";
  s.onchange = () => {
    b.times = Math.min(20, Math.max(1, parseInt(s.value, 10) || 1));
    s.value = b.times;
  };
  s.onclick = e => e.stopPropagation();
  // s.disabled = running;
  s.disabled = running || b.lockedTimes;
  return s;
}
function condSelect(b){
  const s = document.createElement("select");
  s.className = "cond";
  for (const k in CONDS){
    const o = document.createElement("option");
    o.value = k; o.textContent = CONDS[k];
    if (b.cond === k) o.selected = true;
    s.appendChild(o);
  }
  s.onchange = e => { b.cond = e.target.value; };
  s.onclick  = e => e.stopPropagation();
  if (running) s.disabled = true;
  return s;
}
function logicConditionSelect(b, field){
  const s = document.createElement("select");
  s.className = "cond";

  for (const grupo of LOGIC_CONDS){
    const og = document.createElement("optgroup");
    og.label = ["Caminho", "Fogo", "Buraco"][LOGIC_CONDS.indexOf(grupo)];
    for (const [k, label] of Object.entries(grupo)){
      const o = document.createElement("option");
      o.value = k;
      o.textContent = label;
      o.selected = b[field] === k;
      og.appendChild(o);
    }
    s.appendChild(og);
  }

  s.onchange = e => { b[field] = e.target.value; };
  s.onclick = e => e.stopPropagation();
  if (running) s.disabled = true;
  return s;
}

function renderExpr(node, parent, key, block){
  const next = selBlock === block ? currentTarget(block) : null;

  if (!node){
    const s = document.createElement("span");
    const isNext = !!next && next.parent === parent && next.key === key;
    s.className = "slot" + (isNext ? " sel" : "");
    s.textContent = isNext ? "▢ ◀" : "▢";
    s.title = "Toque para preencher este espaço";
    s.onclick = e => {
      e.stopPropagation();
      if (running) return;
      const same = selSlot && selSlot.parent === parent && selSlot.key === key;
      selBlock = block;
      selSlot = same ? null : {block, parent, key};
      renderProgram();
    };
    return s;
  }

  const wrap = document.createElement("span");
  wrap.className = "expr e-" + node.t;

  if (node.t === "cond"){
    wrap.appendChild(logicConditionSelect(node, "key"));
  } else if (node.t === "not"){
    wrap.append("NÃO (");
    wrap.appendChild(renderExpr(node.a, node, "a", block));
    wrap.append(")");
  } else {
    wrap.append("(");
    wrap.appendChild(renderExpr(node.a, node, "a", block));
    wrap.append(node.t === "and" ? " E " : " OU ");
    wrap.appendChild(renderExpr(node.b, node, "b", block));
    wrap.append(")");
  }

  const x = document.createElement("button");
  x.className = "xslot";
  x.textContent = "×";
  x.title = "Remover esta peça";
  x.onclick = e => {
    e.stopPropagation();
    if (running) return;
    parent[key] = null;
    selBlock = block;
    renderProgram();
  };
  wrap.appendChild(x);
  return wrap;
}
function selectZone(ownerId, arm){
  if (running) return;
  selZone = { id:ownerId, arm };
  renderProgram();
}
function addBar(ownerId, arm, empty){
  const isSel = selZone.id === ownerId && selZone.arm === arm;
  const bar = document.createElement("div");
  bar.className = "addbar" + (isSel ? " sel" : "");
  bar.textContent = isSel ? "✛ novos blocos entram aqui"
                  : empty ? "✛ inserir aqui" : "✛";
  bar.title = "Inserir blocos aqui";
  bar.onclick = e => { e.stopPropagation(); selectZone(ownerId, arm); };
  return bar;
}

function zoneEl(ownerId, arm, list){
  const z = document.createElement("div");
  z.className = "zone";

  z.dataset.owner = ownerId;
  z.dataset.arm = arm;

  if (selZone.id === ownerId && selZone.arm === arm) {
    z.classList.add("sel");
  }
  z.onclick = e => {
    e.stopPropagation();
    selectZone(ownerId, arm);
  };

  renderChildren(list, ownerId, arm, z);
  z.appendChild(addBar(ownerId, arm, list.length === 0));
  return z;
}

function renderChildren(list, ownerId, arm, container){
  for(const b of list) container.appendChild(blockEl(b, ownerId, arm));
}

function blockEl(b, ownerId, arm){
  const d = document.createElement("div");
  d.className = "blk pblk " + b.t;
  d.dataset.bid = b.id;
  if (b.locked) d.classList.add("locked");
  // bloco simples seleciona a área onde está;
  // bloco-recipiente seleciona o seu interior ("faça")
  d.onclick = e => {
    e.stopPropagation();
    if (b.t === "ifexpr" || b.t === "while"){
      if (selBlock !== b) selSlot = null;
      selBlock = b;
    }
    if (b.body) selectZone(b.id, "body");
    else selectZone(ownerId, arm);
  };

  d.draggable = b.t !== "else" && !running && !b.locked;
  d.addEventListener("mousedown", e => {
    d.draggable = b.t !== "else" && !running && !b.locked &&
                  !e.target.closest("input, select, button");
  });


  d.addEventListener("dragstart", e => {
    e.stopPropagation();                       
    if (running){ e.preventDefault(); return; }
    dragId = b.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(b.id));   // Firefox exige
    e.dataTransfer.setDragImage(d, 12, 12);
    requestAnimationFrame(() => d.classList.add("dragging"));
  });
  d.addEventListener("dragend", e => {
    e.stopPropagation();
    endDrag();
  });

  const head = document.createElement("div");
  head.className = "hd";
  if (b.t === "if" || b.t === "ifelse"){
    head.append("se existir caminho à ");
    head.appendChild(condSelect(b));
    head.append(" faça");
  } else if (b.t === "ifexpr" || b.t === "while"){
    head.append(b.t === "while" ? "enquanto " : "se ");
    head.appendChild(renderExpr(b.expr, b, "expr", b));
    head.append(" faça");

    const clr = document.createElement("button");
    clr.className = "xslot";
    clr.textContent = "↺";
    clr.title = "Limpar a condição";
    clr.onclick = e => {
      e.stopPropagation();
      if (running) return;
      b.expr = null;
      selBlock = b;
      selSlot = null;
      renderProgram();
    };
    head.appendChild(clr);

  } else if (b.t === "repeatFor"){
    head.append("repetir ");
    head.appendChild(timesInput(b));
    head.append(" vezes");
  } else {
    head.innerHTML = blockLabel(b.t);
  }
  if (b.body) head.title = "Toque para inserir blocos dentro do faça";
  d.appendChild(head);
  
  // if (!b.locked){
    const rm = document.createElement("button");
    rm.className = "rm";
    rm.textContent = "×";
    rm.title = "Remover bloco";
    rm.addEventListener("click", e => {
      e.preventDefault();
      e.stopPropagation();
      if (running) return;

      removeBlock(program, b.id);
      if (selBlock && !findBlock(program, selBlock.id)) selBlock = null;
      if (selZone.id !== null && !findBlock(program, selZone.id)){
        selZone = { id:null, arm:null };
      }
      selSlot = null;
      renderProgram();
    });

    rm.style.display = b.locked ? "none" : ""
    d.appendChild(rm);
  // }

  if (b.body){
    const arm = document.createElement("div");
    arm.className = "arm";
    arm.appendChild(zoneEl(b.id, "body", b.body));
    d.appendChild(arm);
  }

    if (b.t === "ifelse" || (b.t === "ifexpr" && b.hasElse)){
      const lbl = document.createElement("div");
      lbl.className = "armlabel";
      lbl.textContent = "senão faça";
      lbl.title = "Toque para inserir blocos dentro do senão";
      lbl.onclick = e => { e.stopPropagation(); selectZone(b.id, "else"); };

      if (b.t === "ifexpr"){
        const xElse = document.createElement("button");
        xElse.className = "rm";
        xElse.textContent = "×";
        xElse.title = "Remover o senão";
        xElse.onclick = e => {
          e.stopPropagation();
          if (running) return;
          b.hasElse = false;
          b.elseBody = [];
          if (selZone.id === b.id && selZone.arm === "else"){
            selZone = { id:b.id, arm:"body" };
          }
          renderProgram();
        };
        lbl.appendChild(xElse);
      }
      d.appendChild(lbl);

      const arm2 = document.createElement("div");
      arm2.className = "arm";
      arm2.appendChild(zoneEl(b.id, "else", b.elseBody));
      d.appendChild(arm2);
  }

    if (b.t === "ifexpr" && !b.hasElse){
      const add = document.createElement("button");
      add.className = "addelse";
      add.textContent = "+ senão";
      add.onclick = e => {
        e.stopPropagation();
        if (running) return;
        b.hasElse = true;
        selZone = { id:b.id, arm:"else" }; 
        renderProgram();
      };
      d.appendChild(add);
    }
  return d;
}

function renderProgram(){
  const root = $("#progRoot");
  root.innerHTML = "";
  root.classList.toggle("sel", selZone.id === null);

  root.onclick = () => {
    if (running) return;
    selZone = { id:null, arm:null };
    selBlock = null;
    selSlot = null;
    renderProgram();
  };
  if (program.length === 0){
    const h = document.createElement("div");
    h.className = "hintTxt";
    h.textContent = "Seu algoritmo está vazio. Toque nos blocos ao lado para montá-lo!";
    root.appendChild(h);
  } else {
    renderChildren(program, null, null, root);
  }
  root.appendChild(addBar(null, null, program.length === 0));
  const n = countBlocks(program), lim = LEVELS[levelIndex].limit;
  
  const c = $("#counter");
  c.textContent = `Blocos: ${n} / ${lim}`;
  c.classList.toggle("full", n >= lim);
  renderRequired();
}

/* ---------- reordenar por arrastar ---------- */
let dragId = null;
let dropInfo = null;   // { list, index } calculado no dragover

function containsList(b, list){
  return [b.body, b.elseBody].some(l =>
    l && (l === list || l.some(c => containsList(c, list))));
}
function zoneList(z){
  const b = findBlock(program, +z.dataset.owner);
  if (!b) return null;
  return z.dataset.arm === "else" ? b.elseBody : b.body;
}
function clearDropMarks(){
  document.querySelectorAll(".drop-before, .drop-after, .drop-end")
    .forEach(el => el.classList.remove("drop-before", "drop-after", "drop-end"));
}
function endDrag(){
  dragId = null;
  dropInfo = null;
  clearDropMarks();
  document.querySelectorAll(".pblk.dragging")
    .forEach(el => el.classList.remove("dragging"));
}

function moveBlock(id, destList, index){
  const loc = locate(id);
  if (!loc) return;
  const moving = loc.list[loc.index];
  if (moving.locked) return;
  if (containsList(moving, destList)) return;          

  // um "se" leva junto o "senão" que vem logo depois
  const pairs = ELSE_PARENTS.includes(moving.t) && loc.list[loc.index + 1]?.t === "else";
  const chunk = loc.list.slice(loc.index, loc.index + (pairs ? 2 : 1));

  // nunca inserir entre um "se" e o seu "senão"
  if (destList[index]?.t === "else") index++;

  let at = index;
  if (destList === loc.list && index > loc.index){
    at = Math.max(loc.index, index - chunk.length);
  }
  loc.list.splice(loc.index, chunk.length);
  destList.splice(at, 0, ...chunk);
}

const progRoot = $("#progRoot");

progRoot.addEventListener("dragover", e => {
  if (dragId === null || running) return;
  const mv = findBlock(program, dragId);
  const tgt = e.target.closest(".pblk, .zone, #progRoot");
  dropInfo = null;
  clearDropMarks();
  if (!mv || !tgt) return;

  let list, index, mark;
  if (tgt.classList.contains("pblk")){
    const id = +tgt.dataset.bid;
    if (id === mv.id || findBlock(mv.body ?? [], id) || findBlock(mv.elseBody ?? [], id)) return;
    const loc = locate(id);
    const tb = loc.list[loc.index];
    const ref = (tb.body ? tgt.querySelector(":scope > .hd") : tgt).getBoundingClientRect();
    const before = e.clientY < ref.top + ref.height / 2;
    list = loc.list;
    index = loc.index + (before ? 0 : 1);
    mark = before ? "drop-before" : "drop-after";
  } else {
    list = tgt.id === "progRoot" ? program : zoneList(tgt);
    if (!list || containsList(mv, list)) return;
    index = list.length;
    mark = "drop-end";
  }

  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  tgt.classList.add(mark);
  dropInfo = { list, index };
});

progRoot.addEventListener("dragleave", e => {
  if (!progRoot.contains(e.relatedTarget)) clearDropMarks();
});

progRoot.addEventListener("drop", e => {
  if (dragId === null) return;
  e.preventDefault();
  const info = dropInfo, id = dragId;
  endDrag();
  if (!info || running) return;
  moveBlock(id, info.list, info.index);
  renderProgram();
});

/* =====================================================================
   RENDER — tabuleiro
   ===================================================================== */
 
function loadLevel(i){
  levelIndex = i;
  goalLocked = key = null;
  const L = LEVELS[i];
  grid = [...L.grid];
  rows = grid.length; cols = grid[0].length;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++){
    if (grid[y][x] === "S") start = {x, y};
    if (grid[y][x] === "G") goal  = {x, y};
    if (grid[y][x] === "L") goalLocked = {x, y};
    if (grid[y][x] === "K") key = {x, y};
  }
  // program = [];
  program = readProgress().levels?.[currentDifficulty]?.solutions?.[i] ?? hydrate(L.prefill);
  nextId = Math.max(nextId, maxId(program) + 1);
  selZone = defaultZone();
  selBlock = null;
  selSlot = null;
  $("#tip").innerHTML = L.tip;
  $("#lvlTitle").textContent = `Fase ${i+1} de ${LEVELS.length}`;
  requiredBlocks = L.required ?? [];
  renderDots(); renderPalette(); renderBoard(); renderProgram(); renderRequired();
  $("#btnPrev").disabled = (i === 0);
  $("#btnNext").disabled = (i === LEVELS.length-1);
  

  resetPanda();
  saveProgress();
}
function renderDots(){
  const el = $("#dots"); el.innerHTML = "";
  for (let i = 0; i < LEVELS.length; i++){
    const d = document.createElement("div");
    d.className = "dot" + (completed.has(i) ? " done" : "") + (i === levelIndex ? " cur" : "");
    d.textContent = i+1;
    d.title = "Ir para a fase " + (i+1);
    d.onclick = () => { if (!running) loadLevel(i); };
    el.appendChild(d);
  }
}
function isPath(x, y){
  return y>=0 && y<rows && x>=0 && x<cols && grid[y][x] !== "#" && grid[y][x] !== "B";
}
function renderBoard(){
  const board = $("#board");
  const avail = Math.min(380, window.innerWidth - 70);
  cellPx = Math.max(26, Math.min(54, Math.floor(avail/cols), Math.floor(380/rows)));
  board.style.setProperty("--cell", cellPx+"px");
  document.documentElement.style.setProperty("--cell", cellPx+"px");
  board.style.gridTemplateColumns = `repeat(${cols}, ${cellPx}px)`;
  board.innerHTML = "";
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++){
    const c = document.createElement("div");
    c.className = "cell " + (grid[y][x] === "#" ? "wall" : "path");
    if (grid[y][x] === "G"){ c.classList.add("goal"); c.textContent = "🚩"; }
    // if (grid[y][x] === "L"){ c.classList.add("key"); c.textContent = "🔒"; }
    if (grid[y][x] === "L"){ c.classList.add("key", "lockgoal"); c.innerHTML = LOCKED_GOAL_HTML; }
    if (grid[y][x] === "K"){ c.classList.add("key"); c.textContent = "🔑"; }
    if (grid[y][x] === "F"){ c.classList.add("fire"); c.textContent = "🔥"; }
    if (grid[y][x] === "B"){ c.classList.add("hole"); c.textContent = "🕳️"; }
    if (grid[y][x] === "W"){ c.classList.add("water");}
    board.appendChild(c);
  }
  updateGoal();
  const p = document.createElement("div");
  p.id = "panda";
  p.innerHTML = "🐼<div id='pArrow'></div>";
  board.appendChild(p);
}
function setPandaView(){
  const p = $("#panda");
  p.style.transitionDuration = (running ? 0.28*speedF() : 0) + "s";
  p.style.left = panda.x*cellPx + "px";
  p.style.top  = panda.y*cellPx + "px";
  $("#pArrow").style.transform =
    `rotate(${panda.d*90}deg) translate(${cellPx*0.30}px,-6px)`;
}
function resetPanda(){
  grid = [...LEVELS[levelIndex].grid];
  spinDir = null;
  spinCount = 0;
  panda = { x:start.x, y:start.y, d:LEVELS[levelIndex].dir };
  clearHighlights();
  renderBoard();
  setPandaView();
  hasKey = false;
  breath = MAX_BREATH;
  renderBreath();
  jumpCharge = MAX_JUMP;

  renderJumpEnergy();
  updateGoal();
}
function updateGoal(){
  if (!goalLocked) return;          // fase sem chave
  goal = hasKey ? goalLocked : { x:-1, y:-1 };
  const cells = $("#board").children;
  // cells[goalLocked.y*cols + goalLocked.x].textContent = hasKey ? "🚩" : "🔒";
  const gEl = cells[goalLocked.y*cols + goalLocked.x];
  gEl.classList.toggle("lockgoal", !hasKey);
  gEl.innerHTML = hasKey ? "🚩" : LOCKED_GOAL_HTML;
  
  cells[key.y*cols + key.x].textContent = hasKey ? "" : "🔑";
}
async function fallInHole(){
  const p = $("#panda");
  p.style.animationDuration = (0.6 * speedF()) + "s";
  p.classList.add("fall");
  await del(600);
  throw FELL;
}

function renderJumpEnergy() {
    let el = document.getElementById("jumpEnergy");

    if (!el) {
        el = document.createElement("div");
        el.id = "jumpEnergy";
        $("#board").before(el);
    }

    const hasJump = LEVELS[levelIndex].blocks.includes("jump");

    el.style.display = hasJump ? "flex" : "none";

    if (!hasJump) return;

    el.innerHTML = "<span>Pulo</span>" +
        Array.from({ length: MAX_JUMP }, (_, i) =>
            `<i class="${i < jumpCharge ? "on" : ""}"></i>`
        ).join("");
}

function renderBreath(){
  let el = $("#breath");
  if (!el){
    el = document.createElement("div");
    el.id = "breath";
    $("#board").before(el);
  }
  el.style.display = grid.some(r => r.includes("W")) ? "flex" : "none";
  el.innerHTML = "<span>🫧 Fôlego</span>" +
    Array.from({length: MAX_BREATH}, (_, i) =>
      `<i class="${i < breath ? "on" : ""}"></i>`).join("");
}

async function drown(){
  const p = $("#panda");
  const cell = $("#board").children[panda.y * cols + panda.x];
  const dur = (0.7 * speedF()) + "s";

  p.style.animationDuration = dur;
  p.classList.add("sink");

  const fx = document.createElement("div");
  fx.className = "splashfx";
  fx.textContent = "💦";
  fx.style.animationDuration = dur;
  cell.appendChild(fx);

  await del(700);
  throw DROWN;
}

function updateBreath(){
  const inWater = cellAt(panda) === "W";
  $("#panda").classList.toggle("swim", inWater);
  breath = inWater ? breath - 1 : Math.min(MAX_BREATH, breath + 1);
  renderBreath();
}

function renderRequired(){
  const list = requiredBlocks ?? [];
  let el = $("#required");
  if (!el){
    el = document.createElement("div");
    el.id = "required";
      $("#tip").appendChild(el);
  }
  el.style.display = list.length ? "flex" : "none";
  el.innerHTML = "<span>📌 Obrigatório:</span>" + list.map(r => {
    const ok = isRequirementMet(r);
    return `<b class="req${ok ? " ok" : ""}">${ok ? "✓" : "○"} ${reqLabel(r)}</b>`;
  }).join("");
}

/* =====================================================================
   EXECUÇÃO
   ===================================================================== */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SPEEDS = [6, 3, 1, 0.6, 0.35];     // 🐢 … 🐇 (multiplicador dos atrasos)
const speedF = () => SPEEDS[+document.querySelector("#speed").value];
async function del(ms){                  // espera sensível à velocidade e ao Parar
  const end = Date.now() + ms*speedF();
  for (;;){
    if (abortFlag) throw STOP;
    const r = end - Date.now();
    if (r <= 0) return;
    await sleep(Math.min(80, r));
  }
}
const WIN="WIN", WALL="WALL", TIRED="TIRED", STOP="STOP", BURNT="BURNT", FELL="FELL", DROWN="DROWN";
let steps = 0;

function clearHighlights(){
  document.querySelectorAll(".pblk.exec, .armlabel.exec").forEach(e => e.classList.remove("exec"));
}
async function flash(id, ms){
  clearHighlights();
  const el = document.querySelector(`[data-bid="${id}"]`);
  if (el) el.classList.add("exec");
  await del(ms);
}
function ahead(d, dist = 1){
  return { x: panda.x + DIRS[d][0]*dist, y: panda.y + DIRS[d][1]*dist };
}
function cellAt(p){ return grid[p.y]?.[p.x] ?? "#"; }

function evaluateLogicCondition(condKey){
  const [, neg, kind, side] = condKey.match(/^(no)?(path|fire|hole|land)(front|right|left)$/i);
  const dir = (panda.d + { front: 0, right: 1, left: 3 }[side.toLowerCase()]) % 4;
  const k = kind.toLowerCase();
  const n = ahead(dir, k === "land" ? 2 : 1);
  const v = (k === "path" || k === "land")
    ? isPath(n.x, n.y)
    : cellAt(n) === (k === "fire" ? "F" : "B");
  return neg ? !v : v;
}
function condOpen(cond){
  let d = panda.d;
  if (cond === "left")  d = (d+3)%4;
  if (cond === "right") d = (d+1)%4;
  const n = ahead(d);
  return isPath(n.x, n.y);
}
function tick(){
  if (abortFlag) throw STOP;
  if (++steps > 300) throw TIRED;
}
async function runSeq(list){
  for (const b of list){
    if (abortFlag) throw STOP;
    await runBlock(b);
  }
}
function arrive(){
  if (key && panda.x === key.x && panda.y === key.y){
    hasKey = true;
    updateGoal();
  }
  if (panda.x === goal.x && panda.y === goal.y) throw WIN;
}
function maxId(list){
  return list.reduce((m, b) =>
    Math.max(m, b.id, maxId(b.body ?? []), maxId(b.elseBody ?? [])), 0);
}
async function runBlock(b){
  switch (b.t){
    case "move": {
      spinDir = null;
      spinCount = 0;
      tick();
      await flash(b.id, 120);
      const n = ahead(panda.d);

      if (cellAt(n) === "B"){
        panda.x = n.x; panda.y = n.y; setPandaView();
        await del(330);
        await fallInHole();
      }
      
      if (!isPath(n.x, n.y)){
        $("#panda").classList.add("bump");
        await del(320);
        throw WALL;
      } 

      panda.x = n.x; panda.y = n.y;
      setPandaView();
  
      updateBreath();

      if ((cellAt(panda) === "." || cellAt(panda) === "W") && jumpCharge < MAX_JUMP){
        jumpCharge = MAX_JUMP;
        renderJumpEnergy();
      }

      if (grid[panda.y][panda.x] === "F") throw BURNT;
      await del(330);

      if (breath <= 0) await drown();         
      arrive();

      break;
    }

    case "left": case "right": {
      tick();
      await flash(b.id, 120);
      panda.d = b.t === "left" ? (panda.d+3)%4 : (panda.d+1)%4;
      setPandaView();

      if (spinDir === b.t) {
        spinCount++;
      } else {
        spinDir = b.t;
        spinCount = 1;
      }

      if (spinCount === 4) {
        spinCount = 0;
        const front = ahead(panda.d);
        if (cellAt(front) === "F") {
          const row = grid[front.y].split("");
          row[front.x] = ".";
          grid[front.y] = row.join("");

          const cells = $("#board").children;
          const cellEl = cells[front.y * cols + front.x];
          cellEl.classList.remove("fire");
          cellEl.classList.add("wind");
          cellEl.style.animationDuration = (0.6 * speedF()) + "s";
          cellEl.textContent = "💨";
          await del(600);
          cellEl.classList.remove("wind");
          cellEl.textContent = "";
        }
      }

      await del(300);
      break;
    }

    case "repeatKey": {
      let guard = 0;
      while (!(panda.x === key.x && panda.y === key.y)){
        if (abortFlag) throw STOP;
        if (++guard > 120) throw TIRED;
        await flash(b.id, 140);
        const before = steps;
        await runSeq(b.body);
        if (steps === before) throw TIRED;   // corpo vazio / sem ação
      }
      hasKey = true;
      updateGoal();
      break;
    }
    case "repeat": {
      let guard = 0;
      while (!(panda.x === goal.x && panda.y === goal.y)){
        if (abortFlag) throw STOP;
        if (++guard > 120) throw TIRED;
        await flash(b.id, 140);
        const before = steps;
        await runSeq(b.body);
        if (steps === before) throw TIRED;   // corpo vazio / sem ação
      }
      break;
    }
    
    case "repeatFor": {
      for (let i = 0; i < b.times; i++){
        if (abortFlag) throw STOP;
        await flash(b.id, 140);
        const before = steps;
        await runSeq(b.body);
        if (steps === before) throw TIRED;
      }
      break;
    }

    case "while": {
      let guard = 0;
      while (evalExpr(b.expr)){
        if (++guard > 120) throw TIRED;
        tick();
        await flash(b.id, 140);
        await runSeq(b.body);
      }
      break;
    }

    case "jump": {
      tick();
      spinDir = null;
      spinCount = 0;

      if (jumpCharge <= 0) {
        showModal(
          "🦘",
          "Pulo indisponível!",
          "O panda precisa andar em chão firme para recuperar a energia do pulo.",
          "Ok",
          hideModal
        );
        throw TIRED;
      }

      await flash(b.id, 120);

      const mid = ahead(panda.d);
      const end = ahead(panda.d, 2);

      if (cellAt(mid) === "#" || cellAt(end) === "#") {
          $("#panda").classList.add("bump");
          await del(320);
          throw WALL;
      }

      const atravessouAgua = cellAt(mid) === "W";
      const destinoAgua = cellAt(end) === "W";

      jumpCharge--;
      renderJumpEnergy();

      panda.x = end.x;
      panda.y = end.y;
      setPandaView();

      if (destinoAgua) {
          breath--;
      } else if (atravessouAgua) {
          breath -= 1;
      } else {
          breath = Math.min(MAX_BREATH, breath + 1);
      }

      $("#panda").classList.toggle("swim", destinoAgua);
      renderBreath();

      await del(330);

      // if (breath <= 0) await drown();
      if (breath <= 0 && cellAt(panda) === "W") await drown();
      if (cellAt(end) === "B") await fallInHole();
      if (cellAt(end) === "F") throw BURNT;

      arrive();
      break;
    }

    case "if": {
      tick();
      await flash(b.id, 220);
      if (condOpen(b.cond)) await runSeq(b.body);
      break;
    }
    case "ifelse": {
      tick();
      await flash(b.id, 220);
      if (condOpen(b.cond)) await runSeq(b.body);
      else await runSeq(b.elseBody);
      break;
    }
    case "ifexpr": {
      tick();
      await flash(b.id, 220);
      if(evalExpr(b.expr)) {
        await runSeq(b.body);
      } else if(b.hasElse) {
        await runSeq(b.elseBody)
      }
      break;
    }
  }
}


function hasPattern(list, chain){
  for (const b of list){
    const inside = [...(b.body ?? []), ...(b.elseBody ?? [])];
    if (b.t === chain[0] &&
        (chain.length === 1 || hasPattern(inside, chain.slice(1)))) return true;
    if (hasPattern(inside, chain)) return true;
  }
  return false;
}

const isRequirementMet = r => hasPattern(program, r.split(">"));
const missingRequired  = () => requiredBlocks.filter(r => !isRequirementMet(r));

async function execute(){
  if (running) return;
  if (program.length === 0){
    showModal("🤔","Algoritmo vazio","Adicione blocos antes de executar!","Ok", hideModal);
    return;
  }
  
  const missing = missingRequired();
  if (missing.length){
    showModal("📌", "Faltam blocos obrigatórios",
      "Nesta fase você precisa usar: " + missing.map(reqLabel).join(" e ") + ".",
      "Ok", hideModal);
    return;
  }

  if (!programComplete(program)){
    showModal("🧩","Condição incompleta",
      "Preencha todos os ▢ dos blocos se antes de executar.",
      "Ok", hideModal);
    return;
  }
  running = true; abortFlag = false; steps = 0;
  clearResults(program);
  setRunningUI(true);
  resetPanda();
  await sleep(350);
  let result = "end";
  try {
    await runSeq(program);
  } catch(e){
    if (e===WIN || e===WALL || e===TIRED || e===STOP || e===BURNT || e===FELL || e===DROWN) result = e;
    else { running=false; setRunningUI(false); throw e; }
  }
  clearHighlights();
  running = false; setRunningUI(false);
  $("#panda").classList.remove("bump");

  if (result === WIN){
    completed.add(levelIndex);
    renderDots();
    if (levelIndex === LEVELS.length-1){
      showModal("🏆", `Parabéns, você zerou o ${DIFFICULTY_NAMES[currentDifficulty]}!`,
        FINAL_MESSAGES[currentDifficulty],
        "Jogar de novo", ()=>{ hideModal(); completed.clear(); loadLevel(0); });
    } else {
      showModal("🎉","Parabéns!",
        `Você completou a fase ${levelIndex+1} usando ${countBlocks(program)} bloco(s)!`,
        "Próxima fase »", ()=>{ hideModal(); loadLevel(levelIndex+1); });
    }

    completed.add(levelIndex);
    saveProgress(true);
    renderDots();

  } else if (result === WALL){
    showModal("💥","Ai! Bateu na parede…",
      "O panda não conseguiu chegar à bandeira. Revise seu algoritmo e tente outra vez.",
      "Reiniciar fase", ()=>{ hideModal(); resetPanda(); });
  } else if (result === TIRED){
    showModal("😵","O panda cansou!",
      "O algoritmo executou passos demais sem chegar à bandeira. Verifique o que está dentro do repetir.",
      "Reiniciar fase", ()=>{ hideModal(); resetPanda(); });
  } else if (result === BURNT) {
    showModal("🥺","O panda se queimou!",
      "O panda passou por um foco de incêndio. Tente desviar das chamas para que o panda chegue em segurança.",
      "Reiniciar fase", ()=>{ hideModal(); resetPanda(); });
  } else if (result === DROWN) {
    showModal("⛲","O panda afogou!",
      "O panda tentou nadar mais que seu folêgo aguentava. Veficique o limite do panda para que o panda chegue em segurança.",
      "Reiniciar fase", ()=>{ hideModal(); resetPanda(); });
  } else if (result === STOP){
    resetPanda();
  } else if (result === FELL){
    showModal("🕳️","O panda caiu no buraco!",
      "Verifique se há chão do outro lado antes de pular.",
      "Reiniciar fase", ()=>{ hideModal(); resetPanda(); });
  } else {
    showModal("😕","Quase lá…",
      "O algoritmo terminou, mas o panda não chegou à bandeira. Faltam alguns passos!",
      "Reiniciar fase", ()=>{ hideModal(); resetPanda(); });
  }
}

function setRunningUI(on){
  $("#btnRun").disabled = on;
  $("#btnClear").disabled = on;
  $("#btnStop").style.display = on ? "inline-block":"none";
  renderDifficulty();
  renderProgram();
}

/* =====================================================================
   MODAL + buttons
   ===================================================================== */
function showModal(emo,title,msg,btn,cb){
  $("#mEmo").textContent = emo;
  $("#mTitle").textContent = title;
  $("#mMsg").textContent = msg;
  const b = $("#mBtn");
  b.textContent = btn; b.onclick = cb;
  $("#overlay").classList.add("show");
}
function hideModal(){ $("#overlay").classList.remove("show"); }

$("#btnPrev").onclick = ()=>{ if (!running && levelIndex > 0) loadLevel(levelIndex-1); };
$("#btnNext").onclick = ()=>{ if (!running && levelIndex < LEVELS.length-1) loadLevel(levelIndex+1); };
$("#btnRun").onclick = execute;
$("#btnStop").onclick = ()=>{ abortFlag = true; };
$("#btnClear").onclick = ()=>{
  if (running) return;
  program = hydrate(LEVELS[levelIndex].prefill);
  selZone = defaultZone(); selBlock = null; selSlot = null;
  renderProgram(); resetPanda();
};

window.addEventListener("resize", ()=>{ renderBoard(); setPandaView(); });



const btnReset = document.createElement("button");
btnReset.id = "btnReset";
btnReset.className = "act";
btnReset.textContent = "🗑️ Esquecer progresso";
btnReset.onclick = () => {
  if (running) return;
  if (!confirm("Apagar todo o progresso? Isso não pode ser desfeito.")) return;

  try { localStorage.removeItem(SAVE_KEY); }
  catch { /* armazenamento bloqueado */ }

  completed.clear();
  hideModal();
  loadLevel(0);
};
document.body.appendChild(btnReset);

const savedDifficulty = readProgress().difficulty;

if (LEVEL_SETS[savedDifficulty]){
  currentDifficulty = savedDifficulty;
  LEVELS = LEVEL_SETS[savedDifficulty];
}

renderDifficulty();
restoreProgress();