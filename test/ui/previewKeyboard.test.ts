import { expect } from "chai";
import { bindPreviewEscape } from "../../src/modules/ui/previewWindow";

describe("preview keyboard", function () {
  it("only closes the preview for an unmodified, unhandled Escape outside IME composition", function () {
    let keydown: (event: KeyboardEvent) => void = () => {
      throw new Error("missing preview-local listener");
    };
    let closed = 0;
    let prevented = 0;
    bindPreviewEscape({
      addEventListener(type: string, handler: typeof keydown) {
        expect(type).to.equal("keydown");
        keydown = handler;
      },
      close() {
        closed++;
      },
    } as unknown as Window);
    const send = (overrides: Partial<KeyboardEvent> = {}) =>
      keydown({
        key: "Escape",
        preventDefault() {
          prevented++;
        },
        ...overrides,
      } as KeyboardEvent);
    for (const ignored of [
      { key: "/" },
      { defaultPrevented: true },
      { isComposing: true },
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
      { shiftKey: true },
    ])
      send(ignored);
    expect([closed, prevented]).to.deep.equal([0, 0]);
    send();
    expect([closed, prevented]).to.deep.equal([1, 1]);
  });
});
