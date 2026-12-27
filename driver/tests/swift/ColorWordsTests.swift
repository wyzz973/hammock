// 色块的名字换成人叫它的名字。
import Testing
@testable import HammockDriver

@Test func swatchesAreCalledByTheirColour() {
    let known = [
        "rgb 1 0.149131 0 1": "红色 #FF2600", "rgb 1 0.576372 0 1": "橙色 #FF9300", "rgb 0.999424 0.985554 0 1": "黄色 #FFFB00", "rgb 0 0.976805 0 1": "绿色 #00F900",
        "rgb 0.399755 0.613349 0.206014 1": "绿色 #669C35", "rgb 0.667998 0.475121 0.258601 1": "棕色 #AA7942", "rgb 0 0 1": "蓝色 #0000FF", "rgb 0.5 0 1 1": "紫色 #8000FF",
        "rgb 0 0 0 1": "黑色 #000000", "rgb 1 1 1 1": "白色 #FFFFFF", "rgb 0.5 0.5 0.5 1": "灰色 #808080", "rgb 0.1 0.3 0.1 1": "深绿色 #1A4D1A", "rgb 1 0.8 0.8 1": "粉色 #FFCCCC",
        "rgb 0 0 0 0": "透明",
    ]
    for (label, name) in known { #expect(ColorWords.plain(label) == name) }
}

@Test func otherNamesAreLeftAlone() {
    for label in ["选取颜色", "rgb", "rgb 模式", "rgb 1 2 3", "rgb 255 0 0", "RGB 1 0 0 1", ""] { #expect(ColorWords.plain(label) == label) }
}
