import { useState } from "preact/hooks";
import type { Pattern, PatternKey } from "./domain";
import { hex, midiSupported, openMidi, outputs, sendPattern } from "./midi";
import { ActionRow, MenuNote, PrimaryButton, SwitchRow } from "./panel/menu";
import { ChoiceControl, type ValueEditorHost } from "./panel/value-editor";

interface Props {
  editors: ValueEditorHost;
  pattern: Pattern;
  patternKey: PatternKey;
  /** El acceso y la entrada CC viven fuera del panel: siguen activos al cerrarlo. */
  access: MIDIAccess | null;
  onAccess: (access: MIDIAccess) => void;
  runOperation: (work: () => Promise<void>, invoker: HTMLElement) => Promise<void>;
  ccInput: boolean;
  onCcInput: (on: boolean) => void;
  onMessage: (t: string) => void;
  onError: (e: unknown) => void;
}

const preferred = (list: MIDIOutput[]) => (list.find((o) => /td-?3/i.test(o.name ?? "")) ?? list[0])?.id ?? "";

const groupOptions = Array.from({ length: 4 }, (_, value) => ({ value, label: String(value + 1) }));
const slotOptions = Array.from({ length: 16 }, (_, value) => ({ value, label: String(value + 1) }));

export function MidiPanel({ editors, pattern, patternKey, access, onAccess, runOperation, ccInput, onCcInput, onMessage, onError }: Props) {
  const [outs, setOuts] = useState<MIDIOutput[]>(() => access ? outputs(access) : []);
  const [outId, setOutId] = useState(() => preferred(outs));
  const [group, setGroup] = useState(0);
  const [slot, setSlot] = useState(0);
  const [last, setLast] = useState("");

  async function connect() {
    const granted = await openMidi();
    onAccess(granted);
    const list = outputs(granted);
    setOuts(list);
    setOutId(preferred(list));
    const found = list.length ? `${list.length} salida(s) MIDI` : "No hay salidas MIDI (¿cable OTG conectado?)";
    onMessage(ccInput ? `${granted.inputs.size} entrada(s) · ${found}` : found);
  }

  function send() {
    const out = outs.find((o) => o.id === outId);
    if (!out) return onError(new Error("Elegí una salida MIDI"));
    if (!confirm(`SysEx SIN VERIFICAR. ¿Escribir el patrón ${patternKey} en el grupo ${group + 1}, slot ${slot + 1} del TD-3?`)) {
      return;
    }
    try {
      setLast(hex(sendPattern(out, pattern, group, slot)));
      onMessage(`Enviado a ${out.name ?? out.id}`);
    } catch (e) {
      onError(e);
    }
  }

  const current = outs.find((o) => o.id === outId);

  return (
    <div class="m-fill">
      <MenuNote warn>SysEx experimental, no verificado en un TD-3 real. Puede no funcionar o escribir en otro slot. Hacé backup en SynthTribe antes de enviar.</MenuNote>
      {!midiSupported() ? (
        <MenuNote>Este navegador no soporta Web MIDI (usá Chrome en Android).</MenuNote>
      ) : (<>
        <div class="m-list">
          {outs.length === 0
            ? <ActionRow id="midi-connect" label="Conectar" sub="Buscar salidas MIDI USB"
                onClick={(e) => void runOperation(connect, e.currentTarget)} />
            : <label class="m-row">
              <span class="m-row-label">PUERTO</span>
              <select class="m-select" aria-label="Puerto" value={outId} onChange={(e) => setOutId(e.currentTarget.value)}>
                {outs.map((o) => <option key={o.id} value={o.id}>{o.name ?? o.id}</option>)}
              </select>
            </label>}
          <ChoiceControl host={editors} label="Grupo" value={group} options={groupOptions} onApply={setGroup} />
          <ChoiceControl host={editors} label="Slot" value={slot} options={slotOptions} onApply={setSlot} />
          <SwitchRow label="Entrada CC" checked={ccInput} onChange={onCcInput} />
        </div>
        {ccInput && <MenuNote>
          {access ? "Escuchando el controlador, también con el menú cerrado." : "Tocá Conectar para escuchar el controlador."} CC
          74 Cut off · 71 Reso · 72 Decay · 73 Env mod · 16 Accent · 5 Slide · 12 Tuning · 13 Drive · 7 Volume.
        </MenuNote>}
        {last && <pre class="m-hex">{last}</pre>}
        <div class="m-spacer" />
        <PrimaryButton disabled={!current} onClick={send}>ENVIAR PATRÓN {patternKey}</PrimaryButton>
      </>)}
    </div>
  );
}
