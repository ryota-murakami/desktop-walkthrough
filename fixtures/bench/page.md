# Note が説明の横に出るまで

`dw note` は、説明している対象の横にメモを出す。ページが全体を示し、Note がその一段を持つ。ベンチはこのページを毎ラン出す。図とコードと表が、ページを描く時間に入る。

| 段階 | 誰が | 何が決まる |
| --- | --- | --- |
| コマンド | `packages/dw` の `showNote` | テキスト、幅、ステップか答えか |
| ファイル | `explain/note.json` と `note.html` | id と、パネルが報告する frame |
| パネル | HUD の Note | 高さはページ自身の報告。開いた行だけが画面にある |

```mermaid
flowchart LR
  cmd["showNote"] --> file["note.json"]
  file --> panel["Note パネル"]
  panel --> height["ページが高さを報告"]
  height --> shown["note.shown"]
```

幅の下限は 280。ステップの Note はランの一行になり、次のステップが来ると畳まれる。`--keep` の Note は答えとして残り、質問の終わりを決める。高さは、ページが自分の高さを報告するまで 0 のままなので、報告の前には画面に出ていない。

```php
function placeNote(string $id, int $width, ?string $anchor): array
{
    $frame = array(
        'id' => $id,
        'width' => max(280, $width),
        'anchor' => $anchor,
        'height' => 0,
        'waiting' => true,
    );
    if ($anchor !== null) {
        $parts = explode(',', $anchor);
        $frame['x'] = (int) $parts[0];
        $frame['y'] = (int) $parts[1];
        $frame['placed'] = true;
    } else {
        $frame['placed'] = false;
    }
    $frame['shown'] = false;
    return $frame;
}
```

パネルは `note.json` が変わったときにページを読み、高さが来てから枠を置く。`note-shown.json` の id がその Note の id と一致したとき、コマンドは戻る。読んでいるあいだの時間はコマンドの外で、次へを押したあとの Note の表示だけが `dw` の時間に入る。

図は手順の向きだけを示す。コードは枠を置く前の値で、高さはまだ 0 である。表の三行が、コマンドとファイルとパネルの分担である。ページがこの三つを持つのは、ウォークスルーのページが図とコードと表を持つからで、ベンチの数字にはそれを描く時間が入る。アンカーがあるときは画面上の点を枠に写し、ないときはパネルが自分の位置を決める。
