import { $confirm } from '@/components/global-calls/globalCalls';
import { resolveDatasourceRuntimeData } from '@/datasource/runtime';
import type { MDatasourceApiObject } from '@/datasource/datasource';
import { showActionPageDialog } from '@/actions/dialogHost';
import type { ActionExecutor } from '@/actions/types';

function stringInput(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function booleanInput(value: unknown) {
  return value === true;
}

function datasourceInput(value: unknown) {
  return (typeof value === 'object' && value !== null ? value : {}) as MDatasourceApiObject;
}

function numberInput(value: unknown, fallback: number) {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim()
      ? Number(value)
      : fallback;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isFile(value: unknown): value is File {
  return typeof File !== 'undefined' && value instanceof File;
}

function fileInputs(value: unknown): File[] {
  if (isFile(value)) return [value];
  if (!Array.isArray(value)) return [];
  return value.filter(isFile);
}

function acceptInputs(value: unknown): string[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  return values
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function getFileExtension(file: File) {
  const dotIndex = file.name.lastIndexOf('.');
  return dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : '';
}

function fileMatchesAccept(file: File, accept: string[]) {
  if (!accept.length) return true;

  const extension = getFileExtension(file);
  const mime = file.type.toLowerCase();
  return accept.some((item) => {
    if (item.startsWith('.')) return extension === item;
    if (item.endsWith('/*')) return mime.startsWith(item.slice(0, -1));
    return mime === item;
  });
}

function normalizeUploadedFile(file: File, patch: Record<string, unknown> = {}) {
  return {
    name: file.name,
    size: file.size,
    type: file.type,
    ...patch
  };
}

function readRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function mokelayFailureMessage(value: unknown) {
  const response = readRecord(value);
  if (response.ok !== false) return '';

  const error = readRecord(response.error);
  return stringInput(error.message) || '接口请求失败。';
}

function optionalRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function sourcePageAncestry(value: unknown): string[] {
  const source = readRecord(value);
  const ancestry = source._pageAncestry;
  if (!Array.isArray(ancestry)) return [];
  return ancestry
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function hasOwn(value: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function findCurrentPageBlockId(blocks: Record<string, Record<string, unknown>>) {
  return Object.entries(blocks).find(([, data]) => data?._blockType === 'MPage')?.[0] ?? '';
}

function firstStringPath(value: unknown, paths: string[]) {
  for (const path of paths) {
    const result = readPath(value, path);
    if (typeof result === 'string' && result.trim()) {
      return result.trim();
    }
  }

  return '';
}

function readPath(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((cursor, key) => (
    typeof cursor === 'object' && cursor !== null && key in cursor
      ? (cursor as Record<string, unknown>)[key]
      : undefined
  ), value);
}

function extractResponseUrl(value: unknown) {
  return firstStringPath(value, [
    'url',
    'fileUrl',
    'downloadUrl',
    'data.url',
    'data.fileUrl',
    'data.downloadUrl',
    'data.path',
    'result.url',
    'result.fileUrl'
  ]);
}

function normalizeRawResponse(value: unknown) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    Array.isArray(value) ||
    (typeof value === 'object' && value !== null)
  ) {
    return value;
  }

  return {};
}

async function readResponsePayload(response: Response) {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.toLowerCase().includes('json')) {
    return await response.json() as unknown;
  }

  return await response.text();
}

async function uploadToEndpoint(file: File, endpoint: string, inputs: Record<string, unknown>) {
  const formData = new FormData();
  const fileField = stringInput(inputs.fileField) || 'file';
  formData.append(fileField, file);

  const extraFields = readRecord(inputs.fields);
  Object.entries(extraFields).forEach(([key, value]) => {
    if (!key) return;
    if (typeof value === 'string' || value instanceof Blob) {
      formData.append(key, value);
      return;
    }
    formData.append(key, JSON.stringify(value));
  });

  const response = await fetch(endpoint, {
    method: stringInput(inputs.method) || 'POST',
    body: formData,
    ...(endpoint.startsWith('/') ? { credentials: 'include' as const } : {})
  });

  if (!response.ok) {
    throw new Error(`Upload failed: ${response.status} ${response.statusText}`.trim());
  }

  return await readResponsePayload(response);
}

function getDatasourceFileIndex(datasource: MDatasourceApiObject) {
  return datasource.bodyData.findIndex((item) => item.dataType === 'file');
}

function getActionVariableContext(state: Parameters<ActionExecutor>[0]['state']) {
  return {
    ...(state.sourceBlock._variableContext ?? {}),
    blocks: state.blocks
  };
}

async function uploadToDatasource(file: File, datasource: MDatasourceApiObject, state: Parameters<ActionExecutor>[0]['state']) {
  const fileIndex = getDatasourceFileIndex(datasource);
  const runtimeData = await resolveDatasourceRuntimeData(datasource, {
    bodyFiles: fileIndex >= 0 ? { [fileIndex]: file } : undefined,
    variableContext: getActionVariableContext(state)
  });
  return runtimeData.rawResponse;
}

async function uploadWithOssToken(file: File, inputs: Record<string, unknown>, state: Parameters<ActionExecutor>[0]['state']) {
  const tokenDatasource = datasourceInput(inputs.tokenDatasource);
  const tokenRuntimeData = await resolveDatasourceRuntimeData(tokenDatasource, {
    variableContext: getActionVariableContext(state)
  });
  const tokenResponse = tokenRuntimeData.rawResponse;
  const uploadUrl = firstStringPath(tokenResponse, ['uploadUrl', 'data.uploadUrl', 'result.uploadUrl']);
  if (!uploadUrl) {
    throw new Error('OSS token response is missing uploadUrl.');
  }

  const formData = new FormData();
  const tokenFields = readRecord(
    readPath(tokenResponse, 'fields') ??
    readPath(tokenResponse, 'data.fields') ??
    readPath(tokenResponse, 'result.fields')
  );
  Object.entries(tokenFields).forEach(([key, value]) => {
    if (!key) return;
    formData.append(key, typeof value === 'string' ? value : JSON.stringify(value));
  });
  formData.append(stringInput(inputs.fileField) || 'file', file);

  const response = await fetch(uploadUrl, {
    method: stringInput(inputs.method) || 'POST',
    body: formData
  });
  if (!response.ok) {
    throw new Error(`OSS upload failed: ${response.status} ${response.statusText}`.trim());
  }

  const responsePayload = await readResponsePayload(response).catch(() => ({}));
  const publicUrl = firstStringPath(tokenResponse, ['url', 'data.url', 'result.url']);
  return {
    uploadResponse: responsePayload,
    url: publicUrl
  };
}

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "execute_ds",
 *   "displayName": "执行数据源",
 *   "actionType": "action",
 *   "category": "data",
 *   "description": "执行 API 或数据源配置，解析响应并将匹配字段暴露给后续 Action。",
 *   "inputs": [
 *     {
 *       "key": "dsConfig",
 *       "type": "MDatasourceApiObject",
 *       "required": true,
 *       "supportsTemplate": true,
 *       "supportsProcessors": true,
 *       "description": "数据源请求配置。",
 *       "displayName": "数据源配置",
 *       "displayNameEn": "Datasource",
 *       "descriptionEn": "Request configuration and response mappings for this Action.",
 *       "editor": {
 *         "type": "MDatasourceEditor",
 *         "data": {}
 *       }
 *     },
 *     {
 *       "key": "value",
 *       "type": "object",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "dsConfig",
 *       "displayName": "输入值",
 *       "displayNameEn": "Value",
 *       "description": "用于当前动作的输入值，支持固定值或模板。",
 *       "descriptionEn": "Legacy alias for dsConfig.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "object"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "rawResponse",
 *       "type": "unknown",
 *       "description": "接口原始响应。"
 *     },
 *     {
 *       "key": "responses",
 *       "type": "Record<string,unknown>",
 *       "description": "按 schemaSelection 提取的字段。"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "DATASOURCE_REQUEST_FAILED",
 *       "description": "数据源请求失败或返回 Mokelay 错误。"
 *     }
 *   ],
 *   "config": [
 *     {
 *       "key": "dsConfig",
 *       "type": "object",
 *       "description": "支持变量模板和 Processor。"
 *     }
 *   ],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "load",
 *         "action": "execute_ds",
 *         "inputs": {
 *           "dsConfig": {
 *             "template": "{{blocks.query.data}}"
 *           }
 *         },
 *         "outputs": [
 *           "rawResponse",
 *           "responses"
 *         ]
 *       }
 *     }
 *   ],
 *   "sortOrder": 3,
 *   "defaultConfig": {
 *     "alias": "调用数据源",
 *     "inputs": {
 *       "dsConfig": {}
 *     },
 *     "outputs": [
 *       "rawResponse",
 *       "responses",
 *       "data"
 *     ]
 *   }
 * }
 */
export const executeDatasourceAction: ActionExecutor = async ({ inputs, state, requestSnapshot }) => {
  const dsConfig = datasourceInput(inputs.dsConfig ?? inputs.value ?? inputs);
  const runtimeData = await resolveDatasourceRuntimeData(dsConfig, {
    variableContext: getActionVariableContext(state),
    requestSnapshot
  });
  const failureMessage = mokelayFailureMessage(runtimeData.rawResponse);
  if (failureMessage) {
    throw new Error(failureMessage);
  }
  const responses = Object.fromEntries(
    runtimeData.schemaSelectionData.map((field) => [field.path, field.value])
  );
  const matchedOutputs = Object.fromEntries(
    runtimeData.matchingExternalFieldData.map((field) => [field.variable, field.value])
  );

  return {
    rawResponse: runtimeData.rawResponse,
    responses,
    ...matchedOutputs
  };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "confirm",
 *   "displayName": "确认提示",
 *   "actionType": "action",
 *   "category": "ui",
 *   "description": "显示确认对话框，并等待用户选择。",
 *   "inputs": [
 *     {
 *       "key": "title",
 *       "type": "string",
 *       "required": false,
 *       "description": "对话框标题。",
 *       "displayName": "标题",
 *       "displayNameEn": "Title",
 *       "descriptionEn": "Title shown in the dialog.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "content",
 *       "type": "string",
 *       "required": false,
 *       "description": "确认内容。",
 *       "displayName": "提示内容",
 *       "displayNameEn": "Message",
 *       "descriptionEn": "Message shown in the confirmation dialog.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "result",
 *       "type": "boolean",
 *       "description": "用户是否确认。"
 *     }
 *   ],
 *   "errors": [],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "returns result"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "confirm",
 *         "action": "confirm",
 *         "inputs": {
 *           "title": "确认提交",
 *           "content": "是否继续？"
 *         },
 *         "outputs": [
 *           "result"
 *         ]
 *       }
 *     }
 *   ],
 *   "sortOrder": 4,
 *   "defaultConfig": {
 *     "alias": "确认操作",
 *     "inputs": {
 *       "title": "提示",
 *       "content": "是否确认操作？"
 *     },
 *     "outputs": [
 *       "result"
 *     ]
 *   }
 * }
 */
export const confirmAction: ActionExecutor = async ({ inputs }) => {
  const result = await $confirm({
    title: stringInput(inputs.title),
    content: stringInput(inputs.content)
  });
  return { result };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "open_dialog",
 *   "displayName": "打开页面弹窗",
 *   "actionType": "action",
 *   "category": "ui",
 *   "description": "加载指定页面并以弹窗方式打开，关闭时返回页面结果。",
 *   "inputs": [
 *     {
 *       "key": "title",
 *       "type": "string",
 *       "required": false,
 *       "description": "弹窗标题。",
 *       "displayName": "标题",
 *       "displayNameEn": "Title",
 *       "descriptionEn": "Title shown in the dialog.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "pageUUID",
 *       "type": "string",
 *       "required": true,
 *       "description": "页面 UUID。",
 *       "displayName": "目标页面",
 *       "displayNameEn": "Target page",
 *       "descriptionEn": "Fixed page UUID to open. Use the page selector to create or edit the page.",
 *       "editor": {
 *         "type": "MActionPageReferenceEditor",
 *         "data": {}
 *       },
 *       "supportsTemplate": false,
 *       "supportsProcessors": false
 *     },
 *     {
 *       "key": "pageSource",
 *       "type": "user|system",
 *       "required": false,
 *       "defaultValue": "user",
 *       "description": "页面来源。",
 *       "displayName": "页面来源",
 *       "displayNameEn": "Page source",
 *       "descriptionEn": "Whether the target page is a user page or a system page.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "user|system",
 *           "options": [
 *             "user",
 *             "system"
 *           ]
 *         }
 *       },
 *       "supportsTemplate": false,
 *       "supportsProcessors": false
 *     },
 *     {
 *       "key": "context",
 *       "type": "object",
 *       "required": false,
 *       "description": "传给弹窗页面的运行时上下文。",
 *       "displayName": "页面上下文",
 *       "displayNameEn": "Page context",
 *       "descriptionEn": "Context object passed into the opened page.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "object"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "pageUuid",
 *       "type": "string",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "pageUUID",
 *       "displayName": "目标页面（旧字段）",
 *       "displayNameEn": "Target page (legacy)",
 *       "description": "旧版页面 UUID 字段，与 pageUUID 二选一。",
 *       "descriptionEn": "Legacy alias of pageUUID; existing values are preserved.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": false,
 *       "supportsProcessors": false
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "close_result",
 *       "type": "unknown",
 *       "description": "页面关闭时返回的结果。"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "PAGE_NOT_FOUND",
 *       "description": "目标页面不存在或读取失败。"
 *     }
 *   ],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "open",
 *         "action": "open_dialog",
 *         "inputs": {
 *           "title": "编辑",
 *           "pageUUID": "page_settings",
 *           "pageSource": "user"
 *         },
 *         "outputs": [
 *           "close_result"
 *         ]
 *       }
 *     }
 *   ],
 *   "sortOrder": 5,
 *   "defaultConfig": {
 *     "alias": "打开对话框",
 *     "inputs": {
 *       "title": "",
 *       "pageUUID": "",
 *       "pageSource": "user",
 *       "context": {}
 *     },
 *     "outputs": [
 *       "close_result"
 *     ]
 *   }
 * }
 */
export const openDialogAction: ActionExecutor = async ({ inputs, state }) => {
  const closeResult = await showActionPageDialog({
    title: stringInput(inputs.title),
    pageUUID: stringInput(inputs.pageUUID ?? inputs.pageUuid),
    pageSource: inputs.pageSource === 'system' ? 'system' : 'user',
    context: optionalRecord(inputs.context),
    ancestry: sourcePageAncestry(state.sourceBlock)
  });
  return {
    close_result: closeResult
  };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "jump_url",
 *   "displayName": "跳转地址",
 *   "actionType": "action",
 *   "category": "navigation",
 *   "description": "跳转当前窗口或新窗口到指定 URL。",
 *   "inputs": [
 *     {
 *       "key": "url",
 *       "type": "string",
 *       "required": true,
 *       "supportsTemplate": true,
 *       "description": "目标地址。",
 *       "displayName": "链接地址",
 *       "displayNameEn": "URL",
 *       "descriptionEn": "URL to open or download.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "openNew",
 *       "type": "boolean",
 *       "required": false,
 *       "defaultValue": false,
 *       "description": "是否新窗口打开。",
 *       "displayName": "新窗口打开",
 *       "displayNameEn": "Open in a new window",
 *       "descriptionEn": "Open the URL in a new browser tab when enabled.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "boolean"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [],
 *   "errors": [],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": false
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "no-op without browser"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "go",
 *         "action": "jump_url",
 *         "inputs": {
 *           "url": "/settings",
 *           "openNew": false
 *         }
 *       }
 *     }
 *   ],
 *   "sortOrder": 7,
 *   "defaultConfig": {
 *     "alias": "跳转链接",
 *     "inputs": {
 *       "openNew": false,
 *       "url": ""
 *     },
 *     "outputs": []
 *   }
 * }
 */
export const jumpUrlAction: ActionExecutor = ({ inputs }) => {
  const url = stringInput(inputs.url);
  if (!url || typeof window === 'undefined') {
    return {};
  }

  if (booleanInput(inputs.openNew)) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return {};
  }

  window.location.href = url;
  return {};
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "call_block_method",
 *   "displayName": "调用 Block 方法",
 *   "actionType": "action",
 *   "category": "block",
 *   "description": "调用当前页面中指定 Block 实例的方法。",
 *   "inputs": [
 *     {
 *       "key": "blockId",
 *       "type": "string",
 *       "required": true,
 *       "description": "目标 Block ID。",
 *       "displayName": "目标 Block",
 *       "displayNameEn": "Target Block",
 *       "descriptionEn": "ID of the target Block. Unknown IDs can be entered manually.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "blockId"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "method",
 *       "type": "string",
 *       "required": true,
 *       "description": "方法名称。",
 *       "displayName": "方法",
 *       "displayNameEn": "Method",
 *       "descriptionEn": "Method to invoke on the target Block.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "method"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "args",
 *       "type": "unknown",
 *       "required": false,
 *       "description": "方法参数。",
 *       "displayName": "方法参数",
 *       "displayNameEn": "Method arguments",
 *       "descriptionEn": "Arguments declared by the selected Block method. Existing direct input parameters keep their original paths.",
 *       "editor": {
 *         "type": "MActionMethodArgumentsEditor",
 *         "data": {}
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "returnData",
 *       "type": "unknown",
 *       "description": "Block 方法返回值。"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "BLOCK_METHOD_FAILED",
 *       "description": "目标 Block 或方法调用失败。"
 *     }
 *   ],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "refresh",
 *         "action": "call_block_method",
 *         "inputs": {
 *           "blockId": "table",
 *           "method": "refresh"
 *         },
 *         "outputs": [
 *           "returnData"
 *         ]
 *       }
 *     }
 *   ],
 *   "sortOrder": 8,
 *   "defaultConfig": {
 *     "alias": "调用方法",
 *     "inputs": {
 *       "blockId": "",
 *       "method": ""
 *     },
 *     "outputs": [
 *       "returnData"
 *     ]
 *   }
 * }
 */
export const callBlockMethodAction: ActionExecutor = async ({ config, inputs, callBlockMethod }) => {
  const blockId = stringInput(inputs.blockId);
  const method = stringInput(inputs.method);
  const hasArgs = Object.prototype.hasOwnProperty.call(inputs, 'args');
  const returnData = await callBlockMethod(blockId, method, {
    actionConfig: config,
    inputs,
    ...(hasArgs ? { args: inputs.args } : {})
  });
  return { returnData };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "close_dialog",
 *   "displayName": "关闭页面弹窗",
 *   "actionType": "action",
 *   "category": "ui",
 *   "description": "关闭当前或指定页面弹窗，并可在关闭前要求用户确认。",
 *   "inputs": [
 *     {
 *       "key": "blockId",
 *       "type": "string",
 *       "required": false,
 *       "description": "目标页面 Block ID，缺省时使用当前页面。",
 *       "displayName": "目标 Block",
 *       "displayNameEn": "Target Block",
 *       "descriptionEn": "ID of the target Block. Unknown IDs can be entered manually.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "blockId"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "reason",
 *       "type": "string",
 *       "required": false,
 *       "defaultValue": "success",
 *       "description": "关闭原因。",
 *       "displayName": "关闭原因",
 *       "displayNameEn": "Close reason",
 *       "descriptionEn": "Reason reported when the dialog closes.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "result",
 *       "type": "unknown",
 *       "required": false,
 *       "description": "返回给打开弹窗 Action 的结果。",
 *       "displayName": "返回结果",
 *       "displayNameEn": "Result",
 *       "descriptionEn": "Result returned to the caller when the dialog closes.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "unknown"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "confirmBeforeClose",
 *       "type": "boolean",
 *       "required": false,
 *       "defaultValue": false,
 *       "description": "是否关闭前确认。",
 *       "displayName": "关闭前确认",
 *       "displayNameEn": "Confirm before closing",
 *       "descriptionEn": "Ask for confirmation before closing the dialog.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "boolean"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "confirmTitle",
 *       "type": "string",
 *       "required": false,
 *       "displayName": "确认标题",
 *       "displayNameEn": "Confirmation title",
 *       "description": "关闭确认对话框的标题。",
 *       "descriptionEn": "Title of the close confirmation dialog.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "confirmContent",
 *       "type": "string",
 *       "required": false,
 *       "displayName": "确认内容",
 *       "displayNameEn": "Confirmation message",
 *       "description": "关闭确认对话框的提示内容。",
 *       "descriptionEn": "Message of the close confirmation dialog.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "pageUUID",
 *       "type": "string",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "blockId",
 *       "displayName": "目标页面",
 *       "displayNameEn": "Target page",
 *       "description": "选择固定页面，也可以创建或编排子页面。",
 *       "descriptionEn": "Fixed page UUID to open. Use the page selector to create or edit the page.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "pageUuid",
 *       "type": "string",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "blockId",
 *       "displayName": "目标页面（旧字段）",
 *       "displayNameEn": "Target page (legacy)",
 *       "description": "旧版页面 UUID 字段，与 pageUUID 二选一。",
 *       "descriptionEn": "Legacy alias of pageUUID; existing values are preserved.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "pageId",
 *       "type": "string",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "blockId",
 *       "displayName": "页面 ID（兼容）",
 *       "displayNameEn": "Page ID (legacy)",
 *       "description": "兼容旧配置的目标页面 ID。",
 *       "descriptionEn": "Configure page id (legacy).",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "dialogId",
 *       "type": "string",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "blockId",
 *       "displayName": "弹窗 ID（兼容）",
 *       "displayNameEn": "Dialog ID (legacy)",
 *       "description": "兼容旧配置的弹窗 ID。",
 *       "descriptionEn": "Configure dialog id (legacy).",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "closed",
 *       "type": "boolean",
 *       "description": "是否成功关闭。"
 *     },
 *     {
 *       "key": "reason",
 *       "type": "string",
 *       "description": "关闭原因。"
 *     },
 *     {
 *       "key": "result",
 *       "type": "unknown",
 *       "description": "关闭结果。"
 *     }
 *   ],
 *   "errors": [],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "returns closed=false"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "close",
 *         "action": "close_dialog",
 *         "inputs": {
 *           "reason": "saved",
 *           "result": {
 *             "ok": true
 *           }
 *         }
 *       }
 *     }
 *   ],
 *   "sortOrder": 6,
 *   "defaultConfig": {
 *     "alias": "关闭对话框",
 *     "inputs": {
 *       "reason": "success"
 *     },
 *     "outputs": [
 *       "closed",
 *       "reason",
 *       "result"
 *     ]
 *   }
 * }
 */
export const closeDialogAction: ActionExecutor = async ({ inputs, state, callBlockMethod }) => {
  const reason = stringInput(inputs.reason) || 'success';
  const blockId = stringInput(
    inputs.blockId ??
    inputs.pageUUID ??
    inputs.pageUuid ??
    inputs.pageId ??
    inputs.dialogId
  ) || findCurrentPageBlockId(state.blocks);
  const result = hasOwn(inputs, 'result') ? inputs.result : undefined;
  const closeResult = {
    reason,
    ...(result !== undefined ? { result } : {})
  };

  if (booleanInput(inputs.confirmBeforeClose)) {
    const confirmed = await $confirm({
      title: stringInput(inputs.confirmTitle) || '关闭弹窗',
      content: stringInput(inputs.confirmContent) || '确认关闭当前弹窗？'
    });
    if (!confirmed) {
      return {
        closed: false,
        reason,
        ...(result !== undefined ? { result } : {})
      };
    }
  }

  if (!blockId) {
    return {
      closed: false,
      reason,
      ...(result !== undefined ? { result } : {})
    };
  }

  await callBlockMethod(blockId, 'close', {
    inputs: {
      closeResult
    }
  });

  return {
    closed: true,
    reason,
    ...(result !== undefined ? { result } : {})
  };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "upload_file",
 *   "displayName": "上传文件",
 *   "actionType": "action",
 *   "category": "file",
 *   "description": "将一个或多个文件上传到接口、数据源或 OSS Token 指定的存储。",
 *   "inputs": [
 *     {
 *       "key": "files",
 *       "type": "File[]",
 *       "required": true,
 *       "description": "待上传文件。",
 *       "displayName": "上传文件",
 *       "displayNameEn": "Files",
 *       "descriptionEn": "Files to upload, usually supplied by an event template.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "File[]",
 *           "templateOnly": true
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "mode",
 *       "type": "direct|oss-token",
 *       "required": false,
 *       "defaultValue": "direct",
 *       "description": "上传模式。",
 *       "displayName": "上传模式",
 *       "displayNameEn": "Upload mode",
 *       "descriptionEn": "Upload directly or obtain an OSS upload token first.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "direct|oss-token",
 *           "options": [
 *             "direct",
 *             "oss-token"
 *           ]
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "endpoint",
 *       "type": "string",
 *       "required": false,
 *       "description": "直接上传地址。",
 *       "displayName": "上传地址",
 *       "displayNameEn": "Upload URL",
 *       "descriptionEn": "Upload endpoint URL. When empty, the upload datasource is used.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "datasource",
 *       "type": "object",
 *       "required": false,
 *       "description": "数据源上传配置。",
 *       "displayName": "上传数据源",
 *       "displayNameEn": "Upload datasource",
 *       "descriptionEn": "Datasource used to upload the selected files.",
 *       "editor": {
 *         "type": "MDatasourceEditor",
 *         "data": {}
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "accept",
 *       "type": "string|string[]",
 *       "required": false,
 *       "description": "允许的 MIME 或扩展名。",
 *       "displayName": "允许的文件类型",
 *       "displayNameEn": "Accepted file types",
 *       "descriptionEn": "Allowed file extensions or MIME types.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string|string[]"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "maxSize",
 *       "type": "number",
 *       "required": false,
 *       "defaultValue": 0,
 *       "description": "单文件最大字节数。",
 *       "displayName": "文件大小上限",
 *       "displayNameEn": "Maximum file size",
 *       "descriptionEn": "Maximum file size in bytes; zero means no size limit.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "number"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "file",
 *       "type": "unknown",
 *       "required": false,
 *       "legacy": true,
 *       "aliasFor": "files",
 *       "displayName": "单个文件（兼容）",
 *       "displayNameEn": "File (legacy)",
 *       "description": "旧版单文件字段，未配置 files 时使用。",
 *       "descriptionEn": "Legacy alias for files.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "unknown",
 *           "templateOnly": true
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "fileField",
 *       "type": "string",
 *       "required": false,
 *       "defaultValue": "file",
 *       "displayName": "文件字段名",
 *       "displayNameEn": "File field name",
 *       "description": "上传表单中的文件字段名称。",
 *       "descriptionEn": "Multipart form field name for each uploaded file.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "fields",
 *       "type": "object",
 *       "required": false,
 *       "displayName": "附加表单字段",
 *       "displayNameEn": "Additional fields",
 *       "description": "与文件一起上传的额外字段。",
 *       "descriptionEn": "Additional multipart fields sent with the upload.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "object"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "method",
 *       "type": "string",
 *       "required": false,
 *       "defaultValue": "POST",
 *       "displayName": "请求方法",
 *       "displayNameEn": "HTTP method",
 *       "description": "直接上传使用的 HTTP 请求方法。",
 *       "descriptionEn": "HTTP method used for the upload request; defaults to POST.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "tokenDatasource",
 *       "type": "object",
 *       "required": false,
 *       "displayName": "上传凭证数据源",
 *       "displayNameEn": "Upload token datasource",
 *       "description": "获取 OSS 上传地址和表单凭证的数据源。",
 *       "descriptionEn": "Datasource that returns an OSS upload URL and form fields.",
 *       "editor": {
 *         "type": "MDatasourceEditor",
 *         "data": {}
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "files",
 *       "type": "UploadedFile[]",
 *       "description": "上传结果列表。"
 *     },
 *     {
 *       "key": "urls",
 *       "type": "string[]",
 *       "description": "成功解析出的文件 URL。"
 *     },
 *     {
 *       "key": "success",
 *       "type": "boolean",
 *       "description": "是否成功。"
 *     },
 *     {
 *       "key": "rawResponse",
 *       "type": "unknown",
 *       "description": "上传接口原始响应。"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "FILE_INVALID",
 *       "description": "没有文件、类型不允许或文件超过大小限制。"
 *     },
 *     {
 *       "code": "UPLOAD_FAILED",
 *       "description": "上传请求失败。"
 *     }
 *   ],
 *   "config": [
 *     {
 *       "key": "fileField",
 *       "type": "string",
 *       "defaultValue": "file",
 *       "description": "表单文件字段名。"
 *     }
 *   ],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "upload",
 *         "action": "upload_file",
 *         "inputs": {
 *           "files": {
 *             "template": "{{event.files}}"
 *           },
 *           "endpoint": "/api/upload",
 *           "accept": [
 *             "image/png"
 *           ],
 *           "maxSize": 5242880
 *         },
 *         "outputs": [
 *           "files",
 *           "urls"
 *         ]
 *       }
 *     }
 *   ],
 *   "sortOrder": 9,
 *   "defaultConfig": {
 *     "alias": "上传文件",
 *     "inputs": {
 *       "file": {
 *         "template": "{{event.file}}"
 *       },
 *       "mode": "direct",
 *       "endpoint": "",
 *       "fileField": "file"
 *     },
 *     "outputs": [
 *       "files",
 *       "urls",
 *       "success",
 *       "rawResponse"
 *     ]
 *   }
 * }
 */
export const uploadFileAction: ActionExecutor = async ({ inputs, state }) => {
  const files = fileInputs(inputs.files ?? inputs.file);
  if (!files.length) {
    throw new Error('No file was provided for upload.');
  }

  const accept = acceptInputs(inputs.accept);
  const maxSize = numberInput(inputs.maxSize, 0);
  files.forEach((file) => {
    if (!fileMatchesAccept(file, accept)) {
      throw new Error(`File type is not allowed: ${file.name}`);
    }
    if (maxSize > 0 && file.size > maxSize) {
      throw new Error(`File is too large: ${file.name}`);
    }
  });

  const mode = stringInput(inputs.mode) || 'direct';
  const endpoint = stringInput(inputs.endpoint);
  const datasource = datasourceInput(inputs.datasource);
  const uploadedFiles = [];
  const urls: string[] = [];
  const rawResponses = [];

  for (const file of files) {
    const rawResponse = mode === 'oss-token'
      ? await uploadWithOssToken(file, inputs, state)
      : endpoint
        ? await uploadToEndpoint(file, endpoint, inputs)
        : await uploadToDatasource(file, datasource, state);
    const url = extractResponseUrl(rawResponse);
    if (url) urls.push(url);
    rawResponses.push(normalizeRawResponse(rawResponse));
    uploadedFiles.push(normalizeUploadedFile(file, {
      status: 'success',
      ...(url ? { url } : {}),
      response: normalizeRawResponse(rawResponse)
    }));
  }

  return {
    files: uploadedFiles,
    urls,
    success: true,
    rawResponse: rawResponses.length === 1 ? rawResponses[0] : rawResponses
  };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "download_blob",
 *   "displayName": "下载文件",
 *   "actionType": "action",
 *   "category": "file",
 *   "description": "下载 URL、Blob 或 ArrayBuffer，并触发浏览器文件保存。",
 *   "inputs": [
 *     {
 *       "key": "url",
 *       "type": "string",
 *       "required": false,
 *       "description": "下载地址。",
 *       "displayName": "链接地址",
 *       "displayNameEn": "URL",
 *       "descriptionEn": "URL to open or download.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "blob",
 *       "type": "Blob|ArrayBuffer",
 *       "required": false,
 *       "description": "本地二进制数据。",
 *       "displayName": "二进制数据",
 *       "displayNameEn": "Binary data",
 *       "descriptionEn": "Blob or text content to download; a template can supply a runtime Blob.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "Blob|ArrayBuffer"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "fileName",
 *       "type": "string",
 *       "required": false,
 *       "defaultValue": "download",
 *       "description": "保存文件名。",
 *       "displayName": "文件名",
 *       "displayNameEn": "File name",
 *       "descriptionEn": "Name used when downloading the file.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "mime",
 *       "type": "string",
 *       "required": false,
 *       "description": "ArrayBuffer 的 MIME 类型。",
 *       "displayName": "MIME 类型",
 *       "displayNameEn": "MIME type",
 *       "descriptionEn": "MIME type used when creating a Blob from text.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "string"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "revokeObjectUrl",
 *       "type": "boolean",
 *       "required": false,
 *       "defaultValue": true,
 *       "description": "下载后是否释放临时 URL。",
 *       "displayName": "释放临时链接",
 *       "displayNameEn": "Release temporary URL",
 *       "descriptionEn": "Release a generated object URL after the download.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "boolean"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "downloaded",
 *       "type": "boolean",
 *       "description": "是否触发下载。"
 *     },
 *     {
 *       "key": "fileName",
 *       "type": "string",
 *       "description": "最终文件名。"
 *     }
 *   ],
 *   "errors": [],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "returns downloaded=false without browser"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "download",
 *         "action": "download_blob",
 *         "inputs": {
 *           "url": {
 *             "template": "{{actions.load.outputs.url}}"
 *           },
 *           "fileName": "report.xlsx"
 *         },
 *         "outputs": [
 *           "downloaded",
 *           "fileName"
 *         ]
 *       }
 *     }
 *   ],
 *   "sortOrder": 10,
 *   "defaultConfig": {
 *     "alias": "下载文件",
 *     "inputs": {
 *       "url": "",
 *       "fileName": "download"
 *     },
 *     "outputs": [
 *       "downloaded",
 *       "fileName"
 *     ]
 *   }
 * }
 */
export const downloadBlobAction: ActionExecutor = async ({ inputs }) => {
  if (typeof document === 'undefined') {
    return { downloaded: false, fileName: stringInput(inputs.fileName) };
  }

  const fileName = stringInput(inputs.fileName) || 'download';
  const url = stringInput(inputs.url);
  let href = url;
  let objectUrl = '';

  if (!href) {
    const blobInput = inputs.blob;
    const blob = blobInput instanceof Blob
      ? blobInput
      : blobInput instanceof ArrayBuffer
        ? new Blob([blobInput], { type: stringInput(inputs.mime) })
        : undefined;
    if (!blob) {
      return { downloaded: false, fileName };
    }
    objectUrl = URL.createObjectURL(blob);
    href = objectUrl;
  }

  const link = document.createElement('a');
  link.href = href;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();

  if (objectUrl && inputs.revokeObjectUrl !== false) {
    URL.revokeObjectURL(objectUrl);
  }

  return {
    downloaded: true,
    fileName
  };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "flush_event",
 *   "displayName": "等待事件完成",
 *   "actionType": "action",
 *   "category": "event",
 *   "description": "立即执行指定事件的待处理任务并等待完成。",
 *   "inputs": [
 *     {
 *       "key": "blockId",
 *       "type": "string",
 *       "required": true,
 *       "displayName": "目标 Block",
 *       "displayNameEn": "Target Block",
 *       "description": "选择要操作的 Block，也可以输入固定 ID。",
 *       "descriptionEn": "ID of the target Block. Unknown IDs can be entered manually.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "blockId"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "event",
 *       "type": "string",
 *       "required": true,
 *       "displayName": "事件",
 *       "displayNameEn": "Event",
 *       "description": "目标 Block 上需要触发、等待或重试的事件名称。",
 *       "descriptionEn": "Event to invoke on the selected Block.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "event"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "result",
 *       "type": "unknown"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "EVENT_EXECUTION_FAILED",
 *       "description": "目标事件执行失败。"
 *     }
 *   ],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "flush_event",
 *         "action": "flush_event",
 *         "inputs": {
 *           "blockId": "form",
 *           "event": "change"
 *         }
 *       }
 *     }
 *   ],
 *   "sortOrder": 1,
 *   "defaultConfig": {
 *     "alias": "等待事件完成",
 *     "inputs": {
 *       "blockId": "",
 *       "event": "change"
 *     },
 *     "outputs": [
 *       "result"
 *     ]
 *   }
 * }
 */
export const flushEventAction: ActionExecutor = async ({ inputs, controlEvent }) => {
  if (!controlEvent) throw new Error('Event control is unavailable.');
  return { result: await controlEvent('flush', stringInput(inputs.blockId), stringInput(inputs.event)) };
};
/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "retry_event",
 *   "displayName": "重试事件",
 *   "actionType": "action",
 *   "category": "event",
 *   "description": "重试指定事件，未确认请求使用原请求快照。",
 *   "inputs": [
 *     {
 *       "key": "blockId",
 *       "type": "string",
 *       "required": true,
 *       "displayName": "目标 Block",
 *       "displayNameEn": "Target Block",
 *       "description": "选择要操作的 Block，也可以输入固定 ID。",
 *       "descriptionEn": "ID of the target Block. Unknown IDs can be entered manually.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "blockId"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "event",
 *       "type": "string",
 *       "required": true,
 *       "displayName": "事件",
 *       "displayNameEn": "Event",
 *       "description": "目标 Block 上需要触发、等待或重试的事件名称。",
 *       "descriptionEn": "Event to invoke on the selected Block.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "event"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "result",
 *       "type": "unknown"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "EVENT_EXECUTION_FAILED",
 *       "description": "目标事件执行失败。"
 *     }
 *   ],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "retry_event",
 *         "action": "retry_event",
 *         "inputs": {
 *           "blockId": "form",
 *           "event": "change"
 *         }
 *       }
 *     }
 *   ],
 *   "sortOrder": 2,
 *   "defaultConfig": {
 *     "alias": "重试事件",
 *     "inputs": {
 *       "blockId": "",
 *       "event": "change"
 *     },
 *     "outputs": [
 *       "result"
 *     ]
 *   }
 * }
 */
export const retryEventAction: ActionExecutor = async ({ inputs, controlEvent }) => {
  if (!controlEvent) throw new Error('Event control is unavailable.');
  return { result: await controlEvent('retry', stringInput(inputs.blockId), stringInput(inputs.event)) };
};

/**
 * @clientActionDoc
 * {
 *   "version": "1.1",
 *   "sourcePackage": "mokelay-components",
 *   "actionName": "trigger_event",
 *   "displayName": "触发 Block 事件",
 *   "actionType": "action",
 *   "category": "event",
 *   "description": "执行目标 Block 已配置的事件动作并等待完成，不修改字段值或模拟 DOM 事件。",
 *   "inputs": [
 *     {
 *       "key": "blockId",
 *       "type": "string",
 *       "required": true,
 *       "displayName": "目标 Block",
 *       "displayNameEn": "Target Block",
 *       "description": "选择要操作的 Block，也可以输入固定 ID。",
 *       "descriptionEn": "ID of the target Block. Unknown IDs can be entered manually.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "blockId"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "event",
 *       "type": "string",
 *       "required": true,
 *       "displayName": "事件",
 *       "displayNameEn": "Event",
 *       "description": "目标 Block 上需要触发、等待或重试的事件名称。",
 *       "descriptionEn": "Event to invoke on the selected Block.",
 *       "editor": {
 *         "type": "MActionTargetEditor",
 *         "data": {
 *           "target": "event"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     },
 *     {
 *       "key": "payload",
 *       "type": "unknown",
 *       "required": false,
 *       "description": "传递给目标动作链的 event，默认为空对象。",
 *       "displayName": "事件数据",
 *       "displayNameEn": "Event payload",
 *       "descriptionEn": "Payload passed to the target event.",
 *       "editor": {
 *         "type": "MActionValueEditor",
 *         "data": {
 *           "valueType": "unknown"
 *         }
 *       },
 *       "supportsTemplate": true,
 *       "supportsProcessors": true
 *     }
 *   ],
 *   "outputs": [
 *     {
 *       "key": "result",
 *       "type": "array",
 *       "description": "匹配事件的动作执行结果，按配置顺序排列。"
 *     }
 *   ],
 *   "errors": [
 *     {
 *       "code": "EVENT_EXECUTION_FAILED",
 *       "description": "目标或事件不存在、循环触发或动作执行失败。"
 *     }
 *   ],
 *   "config": [],
 *   "nodeSchema": [],
 *   "runtime": [
 *     {
 *       "key": "sideEffect",
 *       "value": true
 *     },
 *     {
 *       "key": "async",
 *       "value": true
 *     },
 *     {
 *       "key": "failureMode",
 *       "value": "throws"
 *     }
 *   ],
 *   "examples": [
 *     {
 *       "action": {
 *         "uuid": "sync",
 *         "action": "trigger_event",
 *         "inputs": {
 *           "blockId": "field",
 *           "event": "change",
 *           "payload": {
 *             "value": "yes"
 *           }
 *         }
 *       }
 *     }
 *   ],
 *   "sortOrder": 0,
 *   "defaultConfig": {
 *     "alias": "触发 Block 事件",
 *     "inputs": {
 *       "blockId": "",
 *       "event": "change",
 *       "payload": {}
 *     },
 *     "outputs": [
 *       "result"
 *     ]
 *   }
 * }
 */
export const triggerEventAction: ActionExecutor = async ({ inputs, triggerEvent }) => {
  if (!triggerEvent) throw new Error('Event triggering is unavailable.');
  const blockId = stringInput(inputs.blockId).trim();
  const event = stringInput(inputs.event).trim();
  if (!blockId || !event) throw new Error('trigger_event requires a blockId and event.');
  return { result: await triggerEvent(blockId, event, hasOwn(inputs, 'payload') ? inputs.payload : {}) };
};

export const actionExecutors: Record<string, ActionExecutor> = {
  trigger_event: triggerEventAction,
  flush_event: flushEventAction,
  retry_event: retryEventAction,
  execute_ds: executeDatasourceAction,
  confirm: confirmAction,
  open_dialog: openDialogAction,
  close_dialog: closeDialogAction,
  jump_url: jumpUrlAction,
  call_block_method: callBlockMethodAction,
  upload_file: uploadFileAction,
  download_blob: downloadBlobAction
};
