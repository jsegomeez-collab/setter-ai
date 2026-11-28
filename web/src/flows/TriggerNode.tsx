import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Zap } from 'lucide-react';
import { TRIGGER_ICON } from './FlowSettings';
import { TRIGGER_LABEL, triggerSummary, type Trigger } from './types';

/**
 * Caja del disparador (Fase 9): cómo empieza el flujo, siempre a la izquierda del primer paso. No es un paso: no se
 * mueve ni se borra. Al pulsarla se abren los ajustes del flujo, que es donde se cambia. Su punto se arrastra hasta
 * otro paso para que ese vaya primero (p. ej. una «Esperar» antes del DM).
 */

export type TriggerNodeData = { trigger: Trigger };
export type TriggerNodeType = Node<TriggerNodeData, 'trigger'>;

export function TriggerNode({ data, selected }: NodeProps<TriggerNodeType>) {
  const Icon = TRIGGER_ICON[data.trigger.type];
  return (
    <div
      className={[
        'w-[230px] cursor-pointer rounded-2xl border border-l-4 border-l-ember-400 bg-g2 text-left shadow-lg transition-colors',
        selected ? 'border-ember-500 shadow-ember-500/10' : 'border-white/10',
      ].join(' ')}
    >
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <Zap size={14} className="text-ember-400" aria-hidden />
        <span className="text-[12px] font-bold text-fog">Disparador</span>
        <span className="ml-auto text-xs text-smoke">Cómo empieza</span>
      </div>
      <div className="flex items-start gap-2 px-3 py-2">
        <Icon size={14} className="mt-0.5 shrink-0 text-mist" aria-hidden />
        <div>
          <p className="text-[12px] font-semibold text-fog">{TRIGGER_LABEL[data.trigger.type]}</p>
          <p className="line-clamp-2 text-[12px] leading-snug text-mist">{triggerSummary(data.trigger)}</p>
        </div>
      </div>
      <p className="border-t border-white/[0.06] px-3 py-1.5 text-xs text-ash">Pulsa para cambiarlo</p>
      <Handle type="source" position={Position.Right} title="Arrastra hasta un paso para que vaya primero" className="!h-3 !w-3 !border-2 !border-g2 !bg-ember-400" />
    </div>
  );
}
