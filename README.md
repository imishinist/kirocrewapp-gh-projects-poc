# Projects Insight

仕事向けの日本語Kiro Crew App。複数repoをissue node IDで束ねます。
このアプリはAI（LLM）を呼び出しません。予測を含む全ての値は、GitHubのデータから決定論的に計算します（同じデータ・同じ選択なら同じ結果）。

表示名は「Projects Insight」です。内部ID（`gh-projects-insights`）、ルート、APIパス、データフォルダは、
導入済みの設定・データ・ルートを壊さないよう変更していません。

## 主な機能（追加分）

- epic / epic group / リリースのレポート（Jiraのエピック・バージョンレポート相当）: 全体と完了の推移を描き、完了の線を直近のペースで右上へ延ばして全体の線と交わる点を完了予測日にします。ペースは直近14/28/56日の完了量（営業日換算）で、28日を採用し、3本の傾きの最小〜最大を帯で示します。サンプル不足・ペース0のときは線を出さず理由を表示します。単純外挿で、全体は現在のissueの作成日から再構成します（過去の割当変更は不明）。リリースのレポートは、選択中のマイルストーン（指定repo）を対象にします。
- epic group: Project設定で複数のepic（epicフィールドの選択肢名）をまとめて保存。別カードで、含まれるepicのissueを重複なく合算したバーンダウンとレポートを表示します。キーが無い既存設定はそのまま動きます。
- epic・epic group・リリースのバーンダウンとベロシティは、current iteration（開始日が今日以前の最後のIteration）までを描画し、それより未来のIterationは描画しません。今日がどのIterationにも入らない間は、開始済みの最新Iterationまでを描画し、全て未来なら描画しません。
- ベロシティの予定: 各Iteration開始日17:00（Asia/Tokyo）までの最後の観測値。確定後は保存して再計算しません。観測が無い場合は「復元不可」、17:00前は「確定前」と表示します。
- 読込中は前回のキャッシュを表示したまま、裏で取得して差し替えます。

- ガントタブ: Projectのissueを、GitHubのsub issue（親issue）の関係で木にして並べ、開始日・終了日のDATEフィールド（またはIterationの期間）でバーを描きます。issueの依存関係（blocked by）は矢印で、後続が先行の終了より前に始まる場合は警告します。日付が片方しか無いissueはバーを出さず、日付を推測しません。親がProject外のissueは、その親を灰色の行で残します。データは `/gantt`（ダッシュボードとは別のcache）から読取専用で取得します。

- コントロールチャート（ダッシュボードのカード）: 完了issueの完了日×サイクルタイム（日）の散布図に、平均・±1標準偏差の帯・直近5件の移動平均を重ね、進行中issueの経過日数（aging）を右の列に置きます。サイクルタイムは、GitHubがissueのtimelineに記録するProject Statusの変更時刻（ProjectV2ItemStatusChangedEvent）から計算し、開始・終了のStatusを選べます（既定は「In progress に最初に入った時刻 → 終了Status（最後の列）に最後に入った時刻」。「issue作成」を選ぶとリードタイム）。開始Statusを経由しない完了、履歴が無いissueは推測せず除外して件数を示します。進行中の経過日数が「平均＋1標準偏差」を超えたものを停滞として▲と文字で示します。完了が5件未満の間は平均・停滞の判定を出しません。取得は専用cache（`/control`、同期は裏で実行）で、epic・マイルストーンでの絞り込みはダッシュボードのcacheから結合します。累積フロー図は、この履歴を使えば将来作れますが、今回は未実装です。

## 論理projectとダッシュボード

設定画面の左からprojectを作成します。名称とGitHub ProjectsのURLを設定し、
「フィールドを読取」でiteration・Number・epic・Statusの候補を読み込みます。
GitHub Projectsは複数指定できます。関連repoのURLも複数保存できます。
スプリント期間は日数で指定でき、空欄ではGitHubのiteration期間を使います。
マイルストーンは指定repoの全milestoneを読み取ります（空のものを含む）。

右上でprojectを切り替え、Rechartsで、
iterationバーン・epicバーン・リリースバーン・予定/完了ベロシティと、epic・epic group・リリースのレポートを表示します。累積フロー図はStatus変更の時刻を取得できないため提供しません。
epicとmilestoneの選択、project設定はSQLiteに保存します。
既存の目標・cache・snapshotは保持し、以前の6指標も「以前の指標」から開けます。

複数Projectsの同名・同種類のfieldを共通化します。
iterationは名前・開始日・期間が同じ場合だけまとめます。
同じissueはnode IDで一度だけ数え、field値の競合は設定順の最初を使い警告します。
Sourcesを変更した場合は別の観測系列になります。以前の観測は削除しません。

**過去の予定を作りません。** 予定の棒は開始日の最初の観測を参考値とし、
計画確定値ではありません。観測がない場合は不明です。
epic/iterationバーンは現在の割当・数値を使う再構成です。
現在のポイントを作成時から適用します（過去のポイント変更日時は未取得）。
リリースは指定repoのmilestone全issueを対象にします。
Number未取得・未設定は既知分に含めず、不足件数を表示します。
自動日次収集は行いません。5分cacheが切れた後の読込で観測を追加します。

要件ごとの実装・試験・未確認は [spec対応記録](docs/spec-implementation.md) を参照してください。

## できること

1. Iterationフィールド・Iteration・件数/任意Numberを選ぶ、営業日のバーンダウン。
2. Iterationごとの完了量。期日・完了・残り・総量。
3. 任意SingleSelectのチェックポイントを縦に並べる月次ロードマップ。
   月内完了件数の目標をSQLiteに保存し、実績・予測・milestoneの期日を表示。
   目標件数と実績の差を直近スループットで割り、目標の達成見込日も表示。
4. チェックポイント別の完了率。未設定も表示。
5. 月別のissue完了数。再開中は除き、最終完了月に一度だけ計上。
6. repo別milestone予測。Projectにあるmilestoneの全issueが対象。

Iteration選択はバーンと上の4数値だけに適用します。
ベロシティは選択したフィールドの全Iterationを比較します。
チェックポイント進捗・月次完了・ロードマップは選択repo内のProject全体です。
milestone予測は対象repoのmilestone全体です。各パネルと選択欄にも範囲を表示します。
空のIterationでバーンが0件でも、全体の指標は残ります。

## Build / テスト

Node 22+、Python 3.12+、gh CLI、Kiro Crew 0.17.0以上。

```sh
cd ui
npm ci
npm run build
npm run preview:build
cd ..
python3 -m unittest discover -s tests -v
```

`@kirocrew/app-sdk` はホストimportmap提供です。npm installしません。
React / ReactDOM / JSX runtimeもCrew版ではexternalにします。
`ui/dist/index.mjs` は導入時にビルドします。

## Crewへローカル導入

```sh
kirocrew app install /absolute/path/to/kirocrewapp-gh-projects-poc
kirocrew app enable gh-projects-insights
```

導入時に自動で`npm ci && npm run build`します。権限カードを確認し、
Projects Insightを開き、「設定」からGitHub ProjectsのURLを入力してprojectを作成します。
既定で選べるデモ・テスト用のprojectはありません。
backendを動かすホストで `gh auth login` を実行してください。
private repoにはrepo、Projects読取にはread:project（またはproject）が必要です。
通常の動作は読取のみ。tokenをブラウザに渡しません。
署名のないlive API呼出しは401です。healthのみ認証不要。
手元のホスト署名ヘルパー `kiro_crew.apps.proxy_auth.verify_proxy_request` を使います。
backendは127.0.0.1にのみbindします。
dataはアプリ専用フォルダのSQLite。個人repo情報を含むので共有しないでください。
目標を消すには同じ月・項目の値を0で保存します。

## テスト用fixtureサーバー（開発者向け・UIには出ません）

e2eとPythonテストだけが使います。画面の選択肢や既定値には出ません。
`backend/server.py --fixture` はGitHubを読まず `fixtures/` の架空データだけを返し、全POSTを拒否します。
loopbackのみで、Playwrightが自動で起動します（`ui/playwright.config.ts`）。
通常のserverでは `id=demo` は404です。

## epicの並び順とepic group

設定の「epicの並び順」で、上へ/下へボタン（キーボードで操作可）により順序を決めます。
ダッシュボードのepic選択とepic groupの候補はこの順で並び、並びにない新しいepicは末尾です。
現在の選択肢にないepicは並びでは無視され、設定画面に印と削除ボタンが出ます。
保存形式は `epicOrder: [名前]`（無いデータは従来どおり名前順）。
epicフィールドを変えても並びは消しません（名前が合うものだけが効きます）。

## 履歴と予測の読み方

- ClosedEvent / ReopenedEventを全ページ取得します。
- 現在の完了はissueのstateを使用します。CLOSEDなのにeventsが空なら警告します。
  該当issueの過去バーンとIteration速度は不明、完了月は集計対象外です。
  closedAtから日時を補ったり、現在完了をOPEN扱いしたりしません。
  予測の完了母数にも履歴不明のissueは含めません。
  履歴が欠けるグループは予測不可です。完了済みでも日付を補いません。
- 過去のIteration割当・ポイント・SingleSelect変更は復元しません。
  バーンとベロシティは**現在のフィールド値での再構成**です。
- 実データ同期が全て成功した時、フィールドと状態の実測をSQLiteに保存します。
  履歴タブに観測時刻を表示。観測前と観測間の変更は不明です。
  実測と再構成を混ぜた線は描きません。
- 土日を除く営業日です。祝日は除外しません。時間帯はJST/UTC/New York。
- 予測は直近28暦日で、最終的に閉じているissueの完了件数 / 営業日。
  同一issueは一度。閉鎖が土日でも母数に含みます。
  2件未満、0件、10年超は予測不可。残0なら本日。
  母数・期間・営業日数を表示します。工数見積や保証ではありません。
  月次目標も同じペースで推計します。将来月はその月の初日から数えます。
  目標量の仕事が用意される仮定です。将来のissue追加は予測しません。
- Number未取得・未設定は既知分に含めず、不足件数を表示します。
  図・表・進捗の数値は既知分です。不足があれば完了率・予測は確定しません。
  0ポイントは有効な値です。件数へ切り替えると全issueを1件ずつ数えます。
- draft / PR / content読取不可は除外件数を表示します。
- milestone予測の対象はProjectに登場するmilestone全体です。
  他のmilestoneやrepo全体を自動探索しません。

## APIとcache

GET `/apps/gh-projects-insights/api/report`:
`demo=false&owner=...&kind=user&number=...`（旧「以前の指標」用。`demo=true` はfixtureサーバーのみ）。
`selection` はJSON（iterationField / iteration / numeric / enum / timezone / repos）。
POST `/apps/gh-projects-insights/api/goals`: project、field、checkpoint、month、amount。

5分cacheで選択を変えても全取得しません。期限後の最初の要求で再同期。
issueの先頭100イベントと100フィールド値は一覧と一緒に取得し、残りだけページングします。
GitHubのrate-limit/接続失敗は自動連打せず、前回の完全なcacheを警告つきで返します。
同期失敗後は5分の再試行待機を入れ、選択変更によるAPI連打を防ぎます。
初回失敗は502。GraphQL部分成功は保存しません。SQLite transactionで一括更新。
同期は要求時のみです。毎日使えば観測が増えますが、自動収集cronはありません。
大規模Projectでは最初の全取得が遅くなります。差分同期は未実装。
ローカルSQLiteはバックアップしてください。自動削除はありません。

## 明示的なGitHub書込

`scripts/seed_test.py --confirm-test-only` のみテストデータを書きます。
この作業で作成したProject #13と専用repo以外へは書きません。
履歴日付を偽装しません。テスト用fixtureと実GitHubは別物です。
`fixtures/test-resources.json` は `seed_test.py` の控えで、アプリは読みません。

## SDK確認元

- https://kiro.dev/docs/crew/apps/sdk/
- https://kiro.dev/docs/crew/apps/manifest/
- https://kiro.dev/docs/crew/apps/build-first-app/

2026-12-25確認。公式のbackend説明と、手元0.17.0の
backend.py / proxy_auth.py / kirocrew-app-sdk.d.tsを照合しています。
