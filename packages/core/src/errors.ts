// 错误分类：让服务端能区分“作者输入问题(400)”“模型输出不合格(502)”与真正的服务器故障(500)。

/** 作者输入缺失或不合法，应返回 400。 */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

/** 模型已返回，但输出无法通过结构校验或被截断，应返回 502。 */
export class ModelOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelOutputError";
  }
}
