> 更新: デモは画面の選択肢から削除した。ここに書くfixtureは `backend/server.py --fixture`（e2e・Pythonテスト専用、UIには出ない）でのみ読む。
> 以下の「デモを選ぶ」操作は通常のアプリでは行えない。

# デモの見方

1. ダッシュボード右上の「プロジェクト」で「デモ」を選ぶ。
2. 「デモの集計」で「issue件数」と「ストーリーポイント」を切り替える。
3. 各カードのIteration、epic、マイルストーンを切り替えて見る。

設定の作成・保存やGitHub接続は不要。選択は保存しない。
基準日は **2026-12-25 12:00 Asia/Tokyo** で固定。
40 issue、6 Iteration、3 epic、3 Status、2 milestone。
10〜12月に完了があり、次回Iterationは空。
データも9個のスナップショットも架空。実測履歴ではない。

## 見所と固定値

| 対象 | 件数 | Number |
|---|---:|---:|
| 全issue | 40 | 155 |
| 12月後半の予定 | 6 | 20 |
| 12月後半の完了 | 3 | 10 |
| 12月後半の残り | 5 | 21 |
| 12/18〜20の理想線 | 4 | 15.5 |
| 最終Status: Done | 35 | 134 |
| 最終Status: In Progress | 2 | 5 |
| 最終Status: Todo | 3 | 16 |

- バーン: 12/16、12/22の途中追加で残りが増える。12/17〜18で減る。
  12/18〜20は理想線が水平。12/26〜27の実績は未来のため不明。
- epic: 初期選択「バリデーション」の基点は件数で
  -3 → -6 → -9 → -12 → -13。Numberで
  -7 → -14 → -21 → -28 → -31。
  当期追加、累積した負の基点、消化を見比べられる。
  「epicの数値（再構成）」で同じ値を確認できる。
- リリース: 初期選択は「冬のリリース」。
  「初回リリース」に切り替えると、完了済みの別範囲が見える。
- ベロシティ: 各開始日の架空スナップショットを予定として使う。
  10月後半〜12月後半の予定は件数6、Number20。
  完了は件数7/7/7/6/3、Number23/23/23/18/10。
  途中追加や持越しがあるため予定と完了は違う。
- 描画は現在日（2026-12-25）のIterationまで。次回（12/28開始）は描画しない。

## データの境界と確認

`fixtures/demo-project.json` はグラフ用の固定fixture。
APIはデモ選択時だけ読み、既存の集計関数へ渡す。
GitHubの読取・書込、DBのcache/snapshot追加、設定保存は行わない。
現在の割当・Numberからのバーン再構成という集計仕様は変えない。
旧「以前の指標」は互換用の `fixtures/demo.json` を引き続き使う。
ユーザーの `spec.md`、既存DB、実ユーザー設定は変更しない。

確認: Python限定25件、Playwright限定4件、TypeScript/production build成功。
固定値・DB分離、実デモAPIでグラフの描画、
件数/Number、土日、選択切替、空Iteration、390px、production ESM。
ブラウザは既存Chromeを使った隔離Playwright。SDKはテスト用fixture。
実hostの正式更新・mount確認、publish、pushは今回の対象外。

表示証拠（隔離Playwrightで取得・目視確認）:

- [バーン・epic・リリース・ベロシティ](../evidence/demo-project-number.png)
- [リリースレポート（fixture）](../evidence/projects-release-report-fixture.png)
