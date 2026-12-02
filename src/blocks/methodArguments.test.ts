// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import MActionCardList from './MActionCardList.vue';
import MActionToolbar from './MActionToolbar.vue';
import MUploadImport from './MUploadImport.vue';
import MAdvanceTable from './MAdvanceTable.vue';
import { methodArgument } from '@/runtime/methodArguments';

it('preserves falsy named arguments and old direct values', () => {
  for (const value of [null, false, 0, '', [], {}]) {
    expect(methodArgument({ args: { value } }, 'value')).toBe(value);
    expect(methodArgument({ inputs: { value } }, 'value')).toBe(value);
    expect(methodArgument({ inputs: { args: { value } } }, 'value')).toBe(value);
  }
  expect(methodArgument('direct', 'key')).toBe('direct');
});

it('sets card data and active state through named Action arguments and direct calls', () => {
  const wrapper = mount(MActionCardList, { props: { edit: false } });
  try {
    wrapper.vm.setItems({ args: { items: [{ id: 'first', title: 'One' }] } });
    expect(wrapper.vm.getData().items).toEqual([{ id: 'first', title: 'One' }]);
    wrapper.vm.setActive({ inputs: { key: 0 } });
    expect(wrapper.vm.getData().activeKey).toBe(0);
    wrapper.vm.setActive('first');
    expect(wrapper.vm.getData().activeKey).toBe('first');
    wrapper.vm.setActive({ args: { key: null } });
    expect(wrapper.vm.getData().activeKey).toBeNull();
  } finally { wrapper.unmount(); }
});

it('adapts toolbar positional flags and aliases without losing false', async () => {
  const wrapper = mount(MActionToolbar, { props: { edit: false, buttons: [{ id: 'save', label: 'Save' }] } });
  try {
    expect(wrapper.vm.getButton({ args: { buttonId: 'save' } })?.id).toBe('save');
    expect(wrapper.vm.getAction({ inputs: { actionId: 'save' } })?.id).toBe('save');
    wrapper.vm.setDisabled({ args: { buttonId: 'save', disabled: true } });
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    wrapper.vm.setDisabled({ args: { buttonId: 'save', disabled: false } });
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    wrapper.vm.setLoading('save', true);
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    wrapper.vm.setLoading({ inputs: { buttonId: 'save', loading: false } });
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
  } finally { wrapper.unmount(); }
});

it('updates upload files using named args and preserves direct file arrays', () => {
  const wrapper = mount(MUploadImport, { props: { edit: false } });
  try {
    wrapper.vm.setValue({ args: { files: [{ name: 'one.txt', url: '/one' }] } });
    expect(wrapper.vm.getData().files).toHaveLength(1);
    wrapper.vm.removeFile({ args: { fileId: 'one.txt' } });
    expect(wrapper.vm.getData().files).toHaveLength(0);
    wrapper.vm.setValue([{ name: 'two.txt' }]);
    expect(wrapper.vm.getData().files[0].name).toBe('two.txt');
    wrapper.vm.removeFile('two.txt');
    expect(wrapper.vm.getData().files).toHaveLength(0);
  } finally { wrapper.unmount(); }
});

it('supports named table search objects and the historical bare query object', async () => {
  const wrapper = mount(MAdvanceTable, { props: { edit: false, rows: [], columns: [] } });
  try {
    await wrapper.vm.search({ args: { searchObject: { query: 'new' } } });
    expect(wrapper.vm.getData().search).toEqual({ query: 'new' });
    await wrapper.vm.search({ args: { query: 'old' } });
    expect(wrapper.vm.getData().search).toEqual({ query: 'old' });
    await wrapper.vm.search({ query: 'direct' });
    expect(wrapper.vm.getData().search).toEqual({ query: 'direct' });
  } finally { wrapper.unmount(); }
});
