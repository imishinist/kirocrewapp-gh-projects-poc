# spec.md対応記録 — 2026-12-26

最終手元検証: Python40件中39成功・host署名SDK1skip、Playwright9件成功。
TypeScript/ESM build、独立preview build成功。npm auditは問題0。
実build成果物は661.59 kB。独立artifact試験と実host統合を区別する。

## 独立確認の2再現への修正

- Aのepic保存1600ms→B→A→milestone保存50msの回帰を追加。
  修正前は最後のm2がm1へ戻ることを確認。project別の最新値を即時保持し、
  設定/選択のPOSTを同じproject内で直列化。古い応答で最新値を上書きしない。
  修正後は最大同時POST1、最新epic/m2を保持し、再読込後も一致。
- Number自体がsnapshot.fieldsにない過去のCFD点を除外し、除外数を表示。
  修正前はTodo=0の点が残ることを確認。修正後はその点だけ除外。
  観測済みNumberのissue単位未設定=0、件数モードは維持する回帰も成功。

この修正でhost導入を再試行していない。実hostの未確認範囲は下記のまま。

正本はユーザーrepoの未追跡spec.md。読取のみで、変更・移動・git追加なし。
既存の検証記録は以前の6指標の記録として保持する。

| 要件 | 実装 | 実行証拠 | 未確認・限界 |
|---|---|---|---|
| 論理project複数 | SQLite projects追加表、設定sidebar、右上select | Store再開・複数保存、API保存/再開、UI再読込 | 実hostの再起動 |
| 複数GitHub Projects | URLリスト、field/iteration正規化、issue ID重複排除 | 異なるfield IDの2入力を統合する単体試験 | 複数の異なる実Projectsでの往復 |
| 名称・複数repo・field補完 | catalog GET、repo候補、型別select | UI catalog/2Sources保存試験 | 大規模repo |
| iteration・集計・epic・期間・milestone repo | 設定保存、Number/件数、期間上書き | 型/URL境界、repo限定と期間試験 | 配置先の既存ユーザー設定との実往復 |
| iterationバーン | Recharts Line、カード内select、現在iteration既定 | demo UI、currentIteration単体試験 | 過去の割当/Numberは現在値による再構成 |
| epicバーン | 残量/当期完了の上下積み棒、選択保存 | 正負/選択保存UI試験 | 過去のepic割当は未取得 |
| releaseバーン | 指定repoの全milestoneと全issue、選択保存 | 空milestone・issueページング単体、5グラフUI | Projects外issueのNumberは未取得なら不明 |
| ベロシティ | 予定/完了の並列棒、予定の観測時刻表 | 観測あり/なし単体試験、UI不明表示 | 予定は開始日観測の参考値。計画確定履歴なし |
| 累積フロー | Status実測をAreaで積み上げ | 観測時刻のみを返す単体、明示fixture UI | 観測前・観測間のStatus履歴なし |
| 旧DBと旧指標保持 | CREATE TABLE追加のみ、旧6指標を別表示 | 旧schemaのgoal、cache、snapshot保持試験、旧UI4試験 | 実hostのDB更新は親側で確認 |
| host entry | ui/相対のdist/index.mjs、default React component | 実host旧URL404/正URL200、build成果物import/provider/API-prefix試験 | artifact試験は隔離SDK fixture。実host確認の代用ではない |

## SDK・導入

公式manifest/SDK/build-first-appと手元Kiro Crew 0.17.0を照合。
公式manifest表の「app root」と、例のdist/index.mjsには記述差がある。
手元routes_static.py / manifest_sections.pyと実HTTPによりui/相対と確認。
AppHost-DYvHrR0B.jsはdefault exportをReact.lazyで既存provider内に描画する。
別rootを作る不要なmount exportは削除した。
React、react-dom、react-dom/client、JSX runtime、app-sdkはhost importmapに存在する。
配布ESMはui/dist/index.mjs。setup onInstall/onUpdateで生成し、build成果物はgit対象外。

実hostの旧二重ui URLは404、正しいURLは200 application/javascript。
正式app update --sourceはNo running gateway answeredで失敗。statusはrunning。
自身dashboardへのbrowser操作も拒否。保護・信頼設定を変更せず、実host更新/mount/APIは親側へ保留。

専用Project13を読取のみで再確認: 6issues、16fields、velocity 2行、epic 2行。
観測なしの予定は全てnull、Status観測0。仕事データの変更・追加LLM・subagentなし。
Playwrightの5グラフ試験は架空fixtureであり、実Status履歴ではない。
