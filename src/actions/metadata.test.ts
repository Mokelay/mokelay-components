import { expect, it } from 'vitest';
import { actionDefinitions } from './metadata';
import { actionExecutors } from './executors';
import { controllerActionDefinitions } from './controllers';
// @ts-expect-error Shared build-time parser is plain JavaScript.
import { collectActionMetadata, validateActionMetadata } from '../../scripts/action-metadata.mjs';

it('generates complete metadata for every registered Action and its defaults', async () => {
  const docs = await collectActionMetadata();
  expect(actionDefinitions.map(doc => doc.actionName).sort()).toEqual([...Object.keys(actionExecutors), ...Object.keys(controllerActionDefinitions)].sort());
  expect(actionDefinitions).toHaveLength(13);
  expect(actionDefinitions).toEqual(docs.map(({ actionName, displayName, description, actionType, inputs, outputs, defaultConfig }: typeof actionDefinitions[number]) =>
    ({ actionName, displayName, description, actionType, inputs, outputs, defaultConfig })));
  for (const doc of actionDefinitions) {
    expect(() => validateActionMetadata(doc)).not.toThrow();
    expect(doc.defaultConfig.alias?.trim()).toBeTruthy();
    for (const field of doc.inputs) {
      expect(typeof field.supportsTemplate).toBe('boolean');
      expect(typeof field.supportsProcessors).toBe('boolean');
    }
  }
});
it('rejects incomplete, duplicate and undocumented input metadata', () => {
  const doc = structuredClone(actionDefinitions[0]);
  doc.inputs[0].displayName = '';
  expect(() => validateActionMetadata(doc)).toThrow();
  doc.inputs[0].displayName = 'Label';
  doc.inputs.push(doc.inputs[0]);
  expect(() => validateActionMetadata(doc)).toThrow();
  doc.inputs.pop();
  doc.defaultConfig.inputs = { missing: 1 };
  expect(() => validateActionMetadata(doc)).toThrow('Undocumented');
});
