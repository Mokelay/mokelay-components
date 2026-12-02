import generated from './metadata.generated';
import type { ActionConfig } from './types';

export interface ActionInputDefinition {
  key: string;
  displayName: string;
  displayNameEn?: string;
  description: string;
  descriptionEn?: string;
  type: string;
  required?: boolean;
  defaultValue?: unknown;
  supportsTemplate?: boolean;
  supportsProcessors?: boolean;
  legacy?: boolean;
  aliasFor?: string;
  editor: { type: string; data: Record<string, unknown> };
}

export interface ActionDefinition {
  actionName: string;
  displayName: string;
  description: string;
  actionType: string;
  inputs: ActionInputDefinition[];
  outputs: Array<{ key: string; type: string; description?: string }>;
  defaultConfig: Pick<ActionConfig, 'alias' | 'inputs' | 'outputs' | 'type' | 'nodes'>;
}

export const actionDefinitions = generated as ActionDefinition[];
export function getActionDefinition(name: string): ActionDefinition | undefined {
  return actionDefinitions.find(definition => definition.actionName === name);
}
