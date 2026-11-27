'use client';

import '@xyflow/react/dist/style.css';
import { Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, type Connection, type NodeProps, type NodeTypes } from '@xyflow/react';
import { useTranslations } from 'next-intl';
import { useMemo, useRef } from 'react';
import { typeLabel } from './labels';
import { connect, disconnect, toFlow, TRIGGER_NODE_ID, type Def } from './graph';

type Data = { label: string; kind: string };

function StepNode({ data, selected }: NodeProps) {
  const d = data as Data;
  const t = useTranslations('workflows');
  const branches = d.kind === 'if_else';
  return (
    <div
      className={`min-w-44 rounded-lg border bg-surface px-3 py-2 text-base shadow-sm ${selected ? 'border-primary ring-2 ring-primary' : 'border-border'}`}
      data-testid={`node-${d.kind}`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="text-xs text-fg-subtle">{typeLabel(t, d.kind)}</div>
      <div className="font-medium">{d.label}</div>
      {branches ? (
        <>
          <Handle id="true" type="source" position={Position.Right} style={{ top: '30%' }} />
          <Handle id="false" type="source" position={Position.Right} style={{ top: '70%' }} />
        </>
      ) : (
        <>
          <Handle id="next" type="source" position={Position.Right} />
          {d.kind === 'iterator' && <Handle id="body" type="source" position={Position.Bottom} />}
        </>
      )}
    </div>
  );
}

function TriggerNode({ data, selected }: NodeProps) {
  const d = data as Data;
  const t = useTranslations('workflows');
  return (
    <div className={`min-w-44 rounded-lg border-2 bg-primary-subtle px-3 py-2 ${selected ? 'border-primary ring-2 ring-primary' : 'border-primary'}`} data-testid="node-trigger">
      <div className="text-xs text-fg-subtle">{t('panel.trigger')}</div>
      <div className="font-medium">{typeLabel(t, d.label)}</div>
      <Handle id="next" type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes: NodeTypes = { step: StepNode, trigger: TriggerNode };

type Props = { def: Def; selectedId: string | null; onSelect: (id: string | null) => void; onChange: (def: Def) => void; readOnly?: boolean };

function Inner({ def, selectedId, onSelect, onChange, readOnly }: Props) {
  const positions = useRef<Record<string, { x: number; y: number }>>({});
  const { nodes, edges } = useMemo(() => {
    const f = toFlow(def, positions.current);
    return { nodes: f.nodes.map((n) => ({ ...n, selected: n.id === selectedId, draggable: !readOnly })), edges: f.edges };
  }, [def, selectedId, readOnly]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      nodesConnectable={!readOnly}
      elementsSelectable
      deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
      onNodeClick={(_, n) => onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
      onNodeDragStop={(_, n) => { positions.current[n.id] = n.position; }}
      onConnect={(c: Connection) => c.source && c.target && onChange(connect(def, c.source, c.target, c.sourceHandle))}
      onEdgesDelete={(es) => onChange(es.reduce((acc, e) => disconnect(acc, e.id), def))}
      onNodesDelete={(ns) => { /* node removal goes through the panel so references are cleaned up */ void ns; }}
      proOptions={{ hideAttribution: true }}
    >
      <Background />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export function WorkflowCanvas(props: Props) {
  return (
    <div className="h-full min-h-96 w-full" data-testid="workflow-canvas">
      <ReactFlowProvider>
        <Inner {...props} />
      </ReactFlowProvider>
    </div>
  );
}

export { TRIGGER_NODE_ID };
