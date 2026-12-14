/**
 * Full-screen dsh-TUI scene for a pending plan review.
 *
 * The component receives the host's React and UI kit through TuiSceneProps.
 * It never imports React or dsh-TUI internals; all state changes go through the
 * injected controller, which owns the original user-questions request.
 */

import { messageOf, planPreviewText } from './fresh-prompt.js';

const ROOT_MENU = [
  { id: 'execute', label: 'Execute plan / 执行计划', hint: 'Approve this review in the current session' },
  { id: 'compact', label: 'Compact and execute / 压缩后执行', hint: 'Compact history, then approve' },
  { id: 'fresh', label: 'Start fresh and execute / 新会话执行', hint: 'Stop this turn, create a new session' },
  { id: 'model', label: 'Model / 模型', hint: 'Choose the execution model' },
  { id: 'effort', label: 'Reasoning effort / 思考强度', hint: 'Choose the execution effort' },
  { id: 'preset', label: 'Agent preset / Agent 模式', hint: 'Choose the fresh-session preset' },
  { id: 'native', label: 'Use native review / 使用原生评审', hint: 'Delegate to dsh-TUI' },
  { id: 'back', label: 'Back to editing / 返回编辑', hint: 'End this turn; plan mode stays active' },
];

const COMPACT_FAILURE_MENU = [
  { id: 'retry', label: 'Retry compaction / 重试压缩', hint: 'Run the same compaction again' },
  { id: 'executeAnyway', label: 'Execute anyway / 仍然执行', hint: 'Approve without compaction' },
  { id: 'back', label: 'Back to editing / 返回编辑', hint: 'Do not approve' },
  { id: 'native', label: 'Use native review / 使用原生评审', hint: 'Delegate to dsh-TUI' },
];

const FRESH_ROWS = [
  { id: 'budget', label: 'Unlimited budget reminder / 无限预算提醒' },
  { id: 'instructions', label: 'Original user instructions / 原始用户指令' },
  { id: 'runtime', label: 'Minimal runtime context / 极简运行环境' },
  { id: 'preset', label: 'Agent preset / Agent 模式' },
  { id: 'confirm', label: 'Confirm fresh execution / 确认新会话执行' },
  { id: 'back', label: 'Back / 返回' },
];

function clamp(index, length) {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(index, length - 1));
}

function modelLabel(selection) {
  if (selection === undefined) return 'not selected / 未选择';
  const effort = selection.reasoningEffort === undefined ? '' : ` · ${selection.reasoningEffort}`;
  return `${selection.provider}/${selection.model}${effort}`;
}

function providerName(providers, id) {
  const found = providers.find((provider) => provider.id === id);
  return found?.name ?? id;
}
/** Plain bilingual wording for one incomplete-instruction reason family. */
function instructionReasonLabel(reason) {
  if (reason === 'batch-limit') return 'page batch limit / 分页批次上限';
  if (reason === 'read-failed') return 'history read failed / 历史读取失败';
  if (reason === 'stalled') return 'pagination made no progress / 分页无进展';
  if (reason === 'source-unavailable') return 'session history unavailable / 会话历史不可读';
  if (reason === 'ambiguous') return 'history does not reach the session start / 历史未覆盖会话起点';
  if (reason === 'cancelled') return 'read cancelled / 读取已取消';
  return 'unknown reason / 未知原因';
}

export function createGreatPlanScene(controller) {
  return function GreatPlanScene({ React, ui, channel, close }) {
    const h = React.createElement;
    const [, setVersion] = React.useState(0);
    const [view, setView] = React.useState('root');
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [compactFailure, setCompactFailure] = React.useState('');
    const [models, setModels] = React.useState({ status: 'idle', items: [], providers: [] });
    const [efforts, setEfforts] = React.useState({ status: 'idle', items: [], defaultEffort: undefined });
    const [presets, setPresets] = React.useState({ status: 'idle', items: [] });
    const [selection, setSelection] = React.useState(() => controller.readSelection(controller.getEntryForAgent(channel.agentId)));
    const [presetId, setPresetId] = React.useState(channel.agentPreset);
    const [switches, setSwitches] = React.useState({
      unlimitedBudget: true,
      includeOriginalInstructions: true,
      includeMinimalContext: true,
    });
    const [preview, setPreview] = React.useState(undefined);
    const [freshError, setFreshError] = React.useState('');
    const [freshResult, setFreshResult] = React.useState(undefined);
    const [menuIndex, setMenuIndex] = React.useState(0);
    const [listIndex, setListIndex] = React.useState(0);
    const [freshIndex, setFreshIndex] = React.useState(0);
    const scrollRef = React.useRef(null);
    const entryRef = React.useRef(undefined);
    const channelIdRef = React.useRef(channel.agentId);

    const liveEntry = controller.getEntryForAgent(channel.agentId) ?? controller.getActiveEntry();
    if (liveEntry !== undefined) entryRef.current = liveEntry;
    const entry = liveEntry ?? entryRef.current;
    channelIdRef.current = channel.agentId;

    React.useEffect(() => {
      if (entry === undefined) return undefined;
      return entry.subscribe(() => setVersion((value) => value + 1));
    }, [entry]);

    React.useEffect(() => () => {
      controller.onSceneUnmount(entryRef.current, channelIdRef.current);
    }, []);

    React.useEffect(() => {
      setSelection(controller.readSelection(entry));
      setPresetId(channel.agentPreset);
      setView('root');
      setPreview(undefined);
      setError('');
      setCompactFailure('');
      setFreshError('');
      setFreshResult(undefined);
      setMenuIndex(0);
      setListIndex(0);
      setFreshIndex(0);
    }, [entry]);

    async function loadModels() {
      setModels({ status: 'loading', items: [], providers: [] });
      try {
        const [items, providers] = await Promise.all([channel.listModels(), channel.listProviders()]);
        setModels({ status: 'ready', items: Array.isArray(items) ? items : [], providers: Array.isArray(providers) ? providers : [] });
      } catch (loadError) {
        setModels({ status: 'error', items: [], providers: [], message: messageOf(loadError) });
      }
    }

    async function loadEfforts() {
      setEfforts({ status: 'loading', items: [], defaultEffort: undefined });
      try {
        const result = await channel.listEfforts(selection === undefined ? undefined : { provider: selection.provider, model: selection.model });
        const items = Array.isArray(result?.efforts) ? result.efforts : [];
        setEfforts({ status: 'ready', items, defaultEffort: result?.defaultEffort });
      } catch (loadError) {
        setEfforts({ status: 'error', items: [], defaultEffort: undefined, message: messageOf(loadError) });
      }
    }

    async function loadPresets() {
      setPresets({ status: 'loading', items: [] });
      try {
        const items = await channel.listPresets();
        setPresets({ status: 'ready', items: Array.isArray(items) ? items : [] });
      } catch (loadError) {
        setPresets({ status: 'error', items: [], message: messageOf(loadError) });
      }
    }

    React.useEffect(() => {
      if (view === 'model' && models.status === 'idle') void loadModels();
      if (view === 'effort' && efforts.status === 'idle') void loadEfforts();
      if (view === 'preset' && presets.status === 'idle') void loadPresets();
    }, [view, models.status, efforts.status, presets.status]);

    React.useEffect(() => {
      if (view !== 'fresh' || entry === undefined) return;
      try {
        setPreview(controller.buildFreshPreview(entry, {
          channel,
          presetId,
          switches,
          selection,
        }));
        setFreshError('');
      } catch (buildError) {
        setPreview(undefined);
        setFreshError(messageOf(buildError));
      }
    }, [view, entry, presetId, switches, selection]);

    const menu = compactFailure === '' ? ROOT_MENU : COMPACT_FAILURE_MENU;
    const freshInstructionsIncomplete = switches.includeOriginalInstructions !== false
      && preview !== undefined
      && preview.instructionsComplete === false;
    const freshRows = freshInstructionsIncomplete
      ? [...FRESH_ROWS.slice(0, 4), { id: 'retryInstructions', label: 'Retry reading / 重试读取' }, ...FRESH_ROWS.slice(4)]
      : FRESH_ROWS;
    const selectedMenuIndex = clamp(menuIndex, menu.length);
    const selectedListIndex = clamp(listIndex, models.items.length);
    const selectedEffortIndex = clamp(listIndex, efforts.items.length + 1);
    const selectedPresetIndex = clamp(listIndex, presets.items.length);
    const selectedFreshIndex = clamp(freshIndex, freshRows.length);

    async function activate(id) {
      if (entry === undefined || entry.state !== 'pending') return;
      if (id === 'execute' || id === 'executeAnyway') {
        setBusy(true);
        setError('');
        const result = await controller.approve(entry);
        setBusy(false);
        if (result.ok) close();
        else setError(result.message);
        return;
      }
      if (id === 'compact' || id === 'retry') {
        setBusy(true);
        setError('');
        setCompactFailure('');
        const result = await controller.compact(entry);
        setBusy(false);
        if (result.ok) close();
        else {
          setCompactFailure(result.message);
          setMenuIndex(0);
        }
        return;
      }
      if (id === 'fresh') {
        setView('fresh');
        setFreshIndex(0);
        return;
      }
      if (id === 'model') {
        setView('model');
        setListIndex(0);
        return;
      }
      if (id === 'effort') {
        setView('effort');
        setListIndex(0);
        return;
      }
      if (id === 'preset') {
        setView('preset');
        setListIndex(0);
        return;
      }
      if (id === 'native') {
        setBusy(true);
        const delegated = await controller.delegate(entry);
        if (!delegated) {
          setBusy(false);
          setError('The native review is no longer available.');
        }
        return;
      }
      if (id === 'back') {
        setBusy(true);
        setError('');
        const result = await controller.dismiss(entry);
        setBusy(false);
        if (result.ok) close();
        else setError(result.message);
      }
    }

    async function confirmFresh() {
      if (entry === undefined) return;
      if (freshInstructionsIncomplete) {
        setFreshError('The plan-mode instructions are not complete; retry the read or turn off carrying original instructions. / 用户指令尚未完整读取，请重试读取或关闭携带原始用户指令。');
        return;
      }
      let activePreview = preview;
      if (activePreview === undefined) {
        try {
          activePreview = controller.buildFreshPreview(entry, { channel, presetId, switches, selection });
          setPreview(activePreview);
        } catch (buildError) {
          setFreshError(messageOf(buildError));
          return;
        }
      }
      setBusy(true);
      setFreshError('');
      setFreshResult(undefined);
      const result = await controller.executeFresh(entry, {
        channel,
        preview: activePreview,
        presetId,
        selection,
        switches,
      });
      setBusy(false);
      if (result.ok) {
        close();
        return;
      }
      setFreshError(result.cleanupError === undefined
        ? result.message
        : `${result.message} (cleanup: ${result.cleanupError})`);
      if (result.newSessionId !== undefined) setFreshResult(result);
    }

    function retryInstructionRead() {
      if (entry === undefined) return;
      try {
        setPreview(controller.buildFreshPreview(entry, { channel, presetId, switches, selection }));
        setFreshError('');
      } catch (buildError) {
        setFreshError(messageOf(buildError));
      }
    }

    function selectModelItem(item) {
      if (entry === undefined) return;
      const next = { provider: item.provider, model: item.id };
      if (selection?.provider === item.provider && selection?.model === item.id && selection.reasoningEffort !== undefined) {
        next.reasoningEffort = selection.reasoningEffort;
      }
      const result = controller.selectModel(entry, next);
      if (result.ok) {
        setSelection(result.selection);
        setView('root');
        setError('');
      } else {
        setError(result.message);
      }
    }

    function selectEffortItem(effort) {
      if (entry === undefined || selection === undefined) {
        setError('Select a model first. / 请先选择模型。');
        return;
      }
      const next = { provider: selection.provider, model: selection.model };
      if (effort.id !== undefined) next.reasoningEffort = effort.id;
      const result = controller.selectModel(entry, next);
      if (result.ok) {
        setSelection(result.selection);
        setView('root');
        setError('');
      } else {
        setError(result.message);
      }
    }

    function selectPresetItem(preset) {
      if (preset.broken !== undefined) {
        setError(`Preset unavailable: ${preset.broken}`);
        return;
      }
      setPresetId(preset.id);
      setView('fresh');
      setFreshIndex(0);
    }

    function toggleSwitch(id) {
      if (id === 'runtime' && presetId !== 'minimal') return;
      setSwitches((current) => ({ ...current, [id]: current[id] !== true }));
    }

    ui.useInput((input, key) => {
      if (entry === undefined || entry.state !== 'pending') {
        if (view === 'fresh' && (entry?.operation === 'fresh' || freshError !== '' || freshResult !== undefined)) {
          if (entry?.operation === 'fresh') return;
          if (key.escape === true || key.return === true) close();
          return;
        }
        if (key.escape === true || key.return === true) close();
        return;
      }
      if (busy) {
        if (key.escape === true && entry.operation === 'compact') controller.cancelCompact(entry);
        return;
      }
      if (view === 'root') {
        if (key.upArrow === true) setMenuIndex((index) => clamp(index - 1, menu.length));
        else if (key.downArrow === true) setMenuIndex((index) => clamp(index + 1, menu.length));
        else if (key.return === true) void activate(menu[selectedMenuIndex].id);
        else if (key.escape === true) void activate('back');
        return;
      }
      if (view === 'model') {
        if (key.upArrow === true) setListIndex((index) => clamp(index - 1, models.items.length));
        else if (key.downArrow === true) setListIndex((index) => clamp(index + 1, models.items.length));
        else if (key.return === true && models.items[selectedListIndex] !== undefined) selectModelItem(models.items[selectedListIndex]);
        else if (key.escape === true) setView('root');
        return;
      }
      if (view === 'effort') {
        const count = efforts.items.length + 1;
        if (key.upArrow === true) setListIndex((index) => clamp(index - 1, count));
        else if (key.downArrow === true) setListIndex((index) => clamp(index + 1, count));
        else if (key.return === true) {
          if (selectedEffortIndex === 0) selectEffortItem({ id: undefined, label: 'Provider default / 提供商默认' });
          else if (efforts.items[selectedEffortIndex - 1] !== undefined) selectEffortItem(efforts.items[selectedEffortIndex - 1]);
        } else if (key.escape === true) setView('root');
        return;
      }
      if (view === 'preset') {
        if (key.upArrow === true) setListIndex((index) => clamp(index - 1, presets.items.length));
        else if (key.downArrow === true) setListIndex((index) => clamp(index + 1, presets.items.length));
        else if (key.return === true && presets.items[selectedPresetIndex] !== undefined) selectPresetItem(presets.items[selectedPresetIndex]);
        else if (key.escape === true) setView('fresh');
        return;
      }
      if (view === 'fresh') {
        if (key.upArrow === true) setFreshIndex((index) => clamp(index - 1, freshRows.length));
        else if (key.downArrow === true) setFreshIndex((index) => clamp(index + 1, freshRows.length));
        else if (input === ' ' || key.space === true) {
          const row = freshRows[selectedFreshIndex];
          if (row !== undefined && ['budget', 'instructions', 'runtime'].includes(row.id)) toggleSwitch(row.id);
        } else if (key.return === true) {
          const row = freshRows[selectedFreshIndex];
          if (row === undefined) return;
          if (row.id === 'budget' || row.id === 'instructions' || row.id === 'runtime') toggleSwitch(row.id);
          else if (row.id === 'retryInstructions') retryInstructionRead();
          else if (row.id === 'preset') {
            setView('preset');
            setListIndex(0);
          } else if (row.id === 'confirm') void confirmFresh();
          else if (row.id === 'back') setView('root');
        } else if (key.escape === true) setView('root');
      }
    });

    function text(content, props = {}) {
      return h(ui.Text, props, content);
    }

    function row(label, hint, selected, key) {
      return h(ui.Box, { key, flexDirection: 'row' },
        text(`${selected ? '› ' : '  '}${label}`, { bold: selected, color: selected ? 'accent' : undefined }),
        hint === undefined ? null : text(`  ${hint}`, { color: 'subtle' }));
    }

    function renderPlan() {
      if (entry === undefined) return null;
      const summary = planPreviewText(entry.plan);
      return h(ui.Box, {
        borderStyle: 'round',
        borderColor: 'subtle',
        flexDirection: 'column',
        flexGrow: 1,
        minHeight: 6,
        paddingX: 1,
      },
      text(`Plan / 计划 · ${summary.preview === '' ? 'untitled / 未命名' : summary.preview}`, { bold: true }),
      h(ui.ScrollBox, { ref: scrollRef, flexGrow: 1 },
        text(entry.plan, { wrap: 'wrap' })));
    }

    function renderRoot() {
      return h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        renderPlan(),
        compactFailure === '' ? null : h(ui.Box, { borderStyle: 'round', borderColor: 'warning', flexDirection: 'column', paddingX: 1, marginTop: 1 },
          text('Compaction failed / 压缩失败', { bold: true, color: 'warning' }),
          text(compactFailure, { color: 'warning' })),
        h(ui.Box, { flexDirection: 'column', marginTop: 1 },
          ...menu.map((item, index) => row(item.label, item.hint, index === selectedMenuIndex, item.id))),
        error === '' ? null : text(error, { color: 'error' }),
        text('↑/↓ select · Enter confirm · Esc back / 返回', { color: 'subtle' }));
    }

    function renderModel() {
      return h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        text('Model / 模型', { bold: true }),
        text(`Current / 当前: ${modelLabel(selection)}`, { color: 'subtle' }),
        models.status === 'loading' ? text('Loading models… / 正在加载模型…', { color: 'subtle' }) : null,
        models.status === 'error' ? text(models.message ?? 'Model catalog failed. / 模型目录加载失败。', { color: 'error' }) : null,
        models.status === 'ready' && models.items.length === 0 ? text('No models available. / 没有可用模型。', { color: 'warning' }) : null,
        h(ui.ScrollBox, { flexGrow: 1 },
          ...models.items.map((item, index) => row(
            `${providerName(models.providers, item.provider)} / ${item.name ?? item.id}`,
            `${item.provider}/${item.id}${selection?.provider === item.provider && selection?.model === item.id ? ' · current / 当前' : ''}`,
            index === selectedListIndex,
            `${item.provider}/${item.id}`,
          ))),
        error === '' ? null : text(error, { color: 'error' }),
        text('↑/↓ select · Enter apply · Esc back / 返回', { color: 'subtle' }));
    }

    function renderEffort() {
      const defaultLabel = efforts.defaultEffort === undefined
        ? 'Provider default / 提供商默认'
        : `Provider default / 提供商默认 (${efforts.defaultEffort})`;
      return h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        text('Reasoning effort / 思考强度', { bold: true }),
        text(`Model / 模型: ${modelLabel(selection)}`, { color: 'subtle' }),
        efforts.status === 'loading' ? text('Loading efforts… / 正在加载思考强度…', { color: 'subtle' }) : null,
        efforts.status === 'error' ? text(efforts.message ?? 'Effort catalog failed. / 思考强度加载失败。', { color: 'error' }) : null,
        h(ui.ScrollBox, { flexGrow: 1 },
          row(defaultLabel, 'clear explicit effort / 清除显式强度', selectedEffortIndex === 0, 'default'),
          ...efforts.items.map((effort, index) => row(
            effort.name ?? effort.id,
            effort.description ?? effort.id,
            selectedEffortIndex === index + 1,
            effort.id,
          ))),
        error === '' ? null : text(error, { color: 'error' }),
        text('↑/↓ select · Enter apply · Esc back / 返回', { color: 'subtle' }));
    }

    function renderPreset() {
      return h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        text('Agent preset / Agent 模式', { bold: true }),
        text(`Current / 当前: ${presetId ?? 'default / 默认'}`, { color: 'subtle' }),
        text('A fresh session applies the preset through native /preset semantics; it may become the future default. / 新会话按原生 /preset 语义应用，可能保存为后续默认。', { color: 'warning' }),
        presets.status === 'loading' ? text('Loading presets… / 正在加载 Agent 模式…', { color: 'subtle' }) : null,
        presets.status === 'error' ? text(presets.message ?? 'Preset catalog failed. / Agent 模式加载失败。', { color: 'error' }) : null,
        h(ui.ScrollBox, { flexGrow: 1 },
          ...presets.items.map((preset, index) => row(
            preset.name ?? preset.id,
            `${preset.id}${preset.isDefault === true ? ' · default / 默认' : ''}${preset.broken === undefined ? '' : ` · unavailable: ${preset.broken}`}`,
            index === selectedPresetIndex,
            preset.id,
          ))),
        error === '' ? null : text(error, { color: 'error' }),
        text('↑/↓ select · Enter apply · Esc back / 返回', { color: 'subtle' }));
    }

    function renderFresh() {
      const runtimeDisabled = presetId !== 'minimal';
      return h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        text('Start fresh and execute / 新会话执行', { bold: true }),
        text('The old turn is stopped, a new session is created, and the reviewed plan is sent as its first message. / 将停止当前回合、新建会话，并把已审核计划作为首条消息发送。', { color: 'subtle' }),
        text('A fresh session applies the preset through native /preset semantics; it may become the future default. / 新会话按原生 /preset 语义应用，可能保存为后续默认。', { color: 'warning' }),
        preview === undefined ? null : h(ui.Box, { flexDirection: 'column', marginTop: 1 },
          text(`Title / 标题: ${preview.title ?? 'auto / 自动'}`, { color: 'subtle' }),
          text(`Total / 总计: ${preview.totalChars} chars · ~${preview.approxTokens} tokens · instructions ${preview.instructionCount}`, { color: 'subtle' }),
          ...preview.blocks.map((block) => text(
            `${block.included ? '[x]' : '[ ]'} ${block.titleKey} · ${block.chars} chars${block.count === undefined ? '' : ` · ${block.count} items`}`,
            { key: block.id, color: block.included ? undefined : 'subtle' },
          )),
          preview.oversized ? text('Large first message (>32,000 chars). / 首条消息较大（超过 32,000 字符）。', { color: 'warning' }) : null),
        freshInstructionsIncomplete
          ? text('Could not confirm that all original user instructions from this plan-mode episode were read. / 未能确认已完整读取本轮的原始用户指令。 · ' + instructionReasonLabel(preview.instructionsReason), { color: 'warning' })
          : null,
        h(ui.Box, { flexDirection: 'column', marginTop: 1 },
          ...freshRows.map((item, index) => {
            const selected = index === selectedFreshIndex;
            if (item.id === 'budget' || item.id === 'instructions' || item.id === 'runtime') {
              const checked = switches[item.id === 'budget' ? 'unlimitedBudget' : item.id === 'instructions' ? 'includeOriginalInstructions' : 'includeMinimalContext'];
              const disabled = item.id === 'runtime' && runtimeDisabled;
              return row(`${checked ? '[x]' : '[ ]'} ${item.label}${disabled ? ' (Minimal only / 仅极简模式)' : ''}`, undefined, selected, item.id);
            }
            if (item.id === 'preset') return row(item.label, presetId ?? 'default / 默认', selected, item.id);
            if (item.id === 'retryInstructions') return row(item.label, 'read again / 重新读取', selected, item.id);
            if (item.id === 'confirm' && freshInstructionsIncomplete) {
              return row(item.label, 'instructions incomplete / 指令未完整读取', selected, item.id);
            }
            return row(item.label, undefined, selected, item.id);
          })),
        freshError === '' ? null : text(freshError, { color: 'error' }),
        freshResult?.newSessionId === undefined ? null : text(`New session retained / 新会话已保留: ${freshResult.newSessionId}`, { color: 'warning' }),
        busy ? text('Working… / 处理中…', { color: 'accent' }) : null,
        text('↑/↓ select · Space toggle · Enter confirm · Esc back / 返回', { color: 'subtle' }));
    }

    let body;
    if (entry === undefined) {
      body = h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        text('No pending plan review. / 没有待审核计划。', { color: 'warning' }),
        text('Esc or Enter to close. / 按 Esc 或 Enter 关闭。', { color: 'subtle' }));
    } else if (entry.state !== 'pending' && view === 'fresh' && (entry.operation === 'fresh' || freshError !== '' || freshResult !== undefined)) {
      body = renderFresh();
    } else if (entry.state !== 'pending') {
      body = h(ui.Box, { flexDirection: 'column', flexGrow: 1 },
        text('The plan review has ended. / 计划审核已结束。', { color: 'warning' }),
        text('Esc or Enter to close. / 按 Esc 或 Enter 关闭。', { color: 'subtle' }));
    } else if (view === 'model') body = renderModel();
    else if (view === 'effort') body = renderEffort();
    else if (view === 'preset') body = renderPreset();
    else if (view === 'fresh') body = renderFresh();
    else body = renderRoot();

    return h(ui.Box, { flexDirection: 'column', flexGrow: 1, paddingX: 1 },
      h(ui.Box, { flexDirection: 'row' },
        text('Great Plan / 卓越计划', { bold: true, color: 'accent' }),
        text(`  ${channel.sessionTitle ?? channel.agentId}`, { color: 'subtle' })),
      text(`Session / 会话: ${channel.agentId} · ${channel.cwd}`, { color: 'subtle' }),
      text(`Model / 模型: ${modelLabel(selection)} · Preset / 模式: ${presetId ?? 'default / 默认'}`, { color: 'subtle' }),
      busy ? text('Working… / 处理中…', { color: 'accent' }) : null,
      body);
  };
}
