import { describe, expect, it } from "vitest";
import { InputError, ModelOutputError, distillFragment, stripInternalLabels } from "../src/index.js";

describe("internal label scrubbing (路N)", () => {
  it("removes leaked route numbers from author-visible text", () => {
    const r = stripInternalLabels("路3 老梗只反写一个默认参数");
    expect(r.hit).toBe(true);
    expect(r.text).toBe("老梗只反写一个默认参数");
  });

  it("handles spaced and punctuated variants", () => {
    expect(stripInternalLabels("路 1：资源来自官府").text).toBe("资源来自官府");
    expect(stripInternalLabels("路6、负面情绪").text).toBe("负面情绪");
  });

  it("leaves ordinary text alone", () => {
    expect(stripInternalLabels("走在大路上").hit).toBe(false);
    expect(stripInternalLabels("走在大路上").text).toBe("走在大路上");
    expect(stripInternalLabels("路10 是别的东西").hit).toBe(false);
  });
});

describe("error classes", () => {
  it("InputError is distinguishable from generic errors", () => {
    const e = new InputError("缺少输入");
    expect(e).toBeInstanceOf(InputError);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe("缺少输入");
  });

  it("ModelOutputError is distinguishable from generic errors", () => {
    const e = new ModelOutputError("结构不合格");
    expect(e).toBeInstanceOf(ModelOutputError);
    expect(e).not.toBeInstanceOf(InputError);
  });

  it("distillFragment rejects empty input as InputError without calling any model", async () => {
    const provider = {
      id: "p",
      name: "t",
      preset: "custom" as const,
      baseUrl: "http://127.0.0.1:9/never",
      model: "m",
      apiKey: "k",
      enabled: true,
    };
    await expect(distillFragment(provider, "   ")).rejects.toBeInstanceOf(InputError);
  });
});
