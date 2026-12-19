import type { CommandCategory, CommandDoc, SampleProgram } from './types';

export interface MsxColorInfo {
  code: number;
  name: string;
  hex: string;
}

export const MSX_COLORS: MsxColorInfo[] = [
  { code: 0, name: '透明/黒', hex: '#000000' },
  { code: 1, name: '黒', hex: '#09090d' },
  { code: 2, name: '緑', hex: '#21c842' },
  { code: 3, name: '薄緑', hex: '#5edc78' },
  { code: 4, name: '青 (MSX標準)', hex: '#1b38b8' },
  { code: 5, name: '水青', hex: '#4f6eff' },
  { code: 6, name: '暗赤', hex: '#c8342e' },
  { code: 7, name: 'シアン', hex: '#3ee4ff' },
  { code: 8, name: '赤', hex: '#ff4848' },
  { code: 9, name: '薄赤', hex: '#ff7b7b' },
  { code: 10, name: '黄', hex: '#e8d03a' },
  { code: 11, name: '薄黄', hex: '#fff07c' },
  { code: 12, name: '濃緑', hex: '#178c31' },
  { code: 13, name: 'マゼンタ', hex: '#d14fd1' },
  { code: 14, name: '灰', hex: '#bcbcbc' },
  { code: 15, name: '白', hex: '#ffffff' },
];

export const CATEGORY_LABELS: Record<CommandCategory | 'all', string> = {
  all: 'すべて',
  display: '画面・表示',
  io: '入力・変数',
  control: '制御・分岐',
  graphics: 'グラフィック',
  sound: '音・計算',
};

export const COMMANDS: CommandDoc[] = [
  {
    id: 'PRINT',
    keyword: 'PRINT',
    aliases: ['?'],
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '文字や計算結果を画面に表示する',
    syntax: 'PRINT 式 [; | , 式 ...]',
    description:
      '画面に文字や数値、計算結果を表示します。末尾に「;」を付けると改行せずに続けて表示でき、「,」を使うと横に揃えて表示できます。',
    params: ['"文字列" : ダブルクォーテーションで囲む', '数式 : 10+20 や変数Aなど', '; : 改行しない'],
    snippet: ['10 PRINT "HELLO MSX!"'],
    example: '10 CLS\n20 PRINT "こんにちは MSX!"\n30 PRINT "10 + 20 ="; 10 + 20',
    tip: '省略形として「?」と書いても PRINT と同じ意味になります。',
  },
  {
    id: 'CLS',
    keyword: 'CLS',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '画面をきれいに消去する',
    syntax: 'CLS',
    description:
      '表示されている文字やグラフィックをすべて消し、カーソルを画面の左上 (0, 0) に戻します。プログラムの最初に書くのが定番です。',
    params: ['引数なし'],
    snippet: ['10 CLS'],
    example: '10 CLS\n20 PRINT "画面をクリアしました！"',
    tip: 'COLOR で背景色を変えたあとに CLS を実行すると、画面全体が新しい背景色になります。',
  },
  {
    id: 'LOCATE',
    keyword: 'LOCATE',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '文字を表示する位置 (X, Y) を指定する',
    syntax: 'LOCATE X, Y',
    description:
      '次に PRINT で文字を表示する開始位置（横 X、縦 Y）を指定します。左上が (0, 0) で、横は 0〜31、縦は 0〜23 の範囲です。',
    params: ['X : 横の位置 (0〜31)', 'Y : 縦の位置 (0〜23)'],
    snippet: ['10 LOCATE 8, 10: PRINT "MSX!"'],
    example: '10 CLS\n20 LOCATE 10, 6\n30 PRINT "真ん中に表示！"',
    tip: 'タイトル画面やゲームのスコア表示を好きな場所に配置するときに大活躍します。',
  },
  {
    id: 'COLOR',
    keyword: 'COLOR',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '文字色・背景色・枠の色を変える',
    syntax: 'COLOR 文字色, 背景色, 枠色',
    description:
      'MSX の 0〜15 番の色コードを使って、文字の色（前景色）、背景の色、外枠の色を設定します。後ろの引数は省略できます。',
    params: ['文字色 : 0〜15 (15=白, 10=黄)', '背景色 : 0〜15 (4=青, 1=黒)', '枠色 : 0〜15'],
    snippet: ['10 COLOR 15, 4, 4'],
    example: '10 COLOR 11, 1, 4\n20 CLS\n30 PRINT "黒背景に黄色の文字！"',
    tip: '色コードの番号は右上の「色コード」タブでいつでも確認できます。',
  },
  {
    id: 'SCREEN',
    keyword: 'SCREEN',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '画面モード（文字用／グラフィック用）を切り替える',
    syntax: 'SCREEN モード番号',
    description:
      '画面の表示モードを切り替えます。SCREEN 0 は文字メインの画面、SCREEN 2 は 256×192 ドットのカラフルな図形を描けるグラフィック画面です。',
    params: ['0 : テキスト画面', '1 : 標準画面', '2 / 5 : グラフィック画面 (256×192)'],
    snippet: ['10 SCREEN 2'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 CIRCLE (128, 96), 50, 7',
    tip: 'LINE や CIRCLE などの図形命令を使う前に SCREEN 2 を書いておくと本格的です。',
  },
  {
    id: 'INPUT',
    keyword: 'INPUT',
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: 'キーボードから文字や数値を受け取る',
    syntax: 'INPUT ["質問文";] 変数名',
    description:
      'プログラムを一時停止し、プレイヤーにキーボードから数値や文字を入力してもらいます。入力された値は変数に保存されます。文字列を受け取るときは変数名の最後に $ を付けます。',
    params: ['"質問文" : 画面に出す案内（省略可）', '変数名 : A (数値) または N$ (文字列)'],
    snippet: ['10 INPUT "なまえは"; N$', '20 PRINT "ようこそ "; N$; " さん!"'],
    example: '10 CLS\n20 INPUT "あなたの名前は"; N$\n30 PRINT "こんにちは、"; N$; " さん!"',
    tip: '実行中に INPUT に到達すると、右下の入力欄が黄色く光って入力できるようになります。',
  },
  {
    id: 'LET',
    keyword: 'LET',
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '変数に数値や文字を代入する',
    syntax: '[LET] 変数 = 式',
    description:
      '変数（データを入れる箱）に数値や文字を入れます。MSX BASIC では LET を省略して「A = 10」「N$ = "MSX"」のように書くこともできます。',
    params: ['変数 : A, SCORE (数値) / N$ (文字列)', '式 : 代入する値や計算式'],
    snippet: ['10 A = 100', '20 PRINT "SCORE ="; A'],
    example: '10 LET HP = 50\n20 HP = HP + 25\n30 PRINT "HP:"; HP',
    tip: '末尾に「$」が付く変数は文字専用、付かない変数は数値専用です。',
  },
  {
    id: 'REM',
    keyword: 'REM',
    aliases: ["'"],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: 'プログラムにメモ（コメント）を書く',
    syntax: 'REM コメント文   または   \' コメント文',
    description:
      '実行には影響しないメモを書けます。あとで読み返したときに分かりやすいように説明を残しておきましょう。',
    params: ['コメント文 : 自由なメモ'],
    snippet: ['10 REM ここにプログラムの説明を書く'],
    example: '10 REM あいさつプログラム\n20 PRINT "おはよう！"',
    tip: 'シングルクォーテーション「\'」でも同じようにコメントが書けます。',
  },
  {
    id: 'IF',
    keyword: 'IF...THEN',
    aliases: ['IF', 'THEN', 'ELSE'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '条件によって処理やジャンプ先を変える',
    syntax: 'IF 条件 THEN 命令または行番号 [ELSE 命令]',
    description:
      '条件が成り立つとき（真）に THEN の後ろを実行します。成り立たないとき（偽）に ELSE の後ろを実行することもできます。',
    params: ['条件 : A = 1, X > 10, N$ = "Y" など', 'THEN : 条件成立時の命令や行番号', 'ELSE : 不成立時の命令（省略可）'],
    snippet: ['10 IF A = 1 THEN PRINT "あたり!" ELSE PRINT "はずれ"'],
    example: '10 A = 10\n20 IF A >= 10 THEN PRINT "10以上です!" ELSE PRINT "10未満です"',
    tip: '「=」「<> (等しくない)」「<」「>」「<=」「>=」が使えます。行番号整理を使うと THEN 100 のジャンプ先も自動更新されます！',
  },
  {
    id: 'FOR',
    keyword: 'FOR...NEXT',
    aliases: ['FOR', 'NEXT', 'TO'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '決まった回数だけ処理を繰り返す',
    syntax: 'FOR 変数 = 開始 TO 終了 [STEP 増分] ... NEXT 変数',
    description:
      '変数の値を「開始」から「終了」まで少しずつ変えながら、FOR から NEXT までの間をくり返し実行します。',
    params: ['開始 TO 終了 : くり返す範囲', 'STEP : 1回ごとの増減（省略すると1）'],
    snippet: ['10 FOR I = 1 TO 5', '20 PRINT "カウント:"; I', '30 NEXT I'],
    example: '10 CLS\n20 FOR I = 1 TO 5\n30 PRINT I; "回目のループ！"\n40 NEXT I',
    tip: '図形を少しずつずらして描くときや、カウントダウン（STEP -1）に便利です。',
  },
  {
    id: 'GOTO',
    keyword: 'GOTO',
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '指定した行番号へジャンプする',
    syntax: 'GOTO 行番号',
    description:
      'プログラムの流れを指定した行番号へ一気に移動させます。ゲームのリトライやメニュー選択でよく使われます。',
    params: ['行番号 : ジャンプ先の行番号'],
    snippet: ['10 GOTO 10'],
    example: '10 CLS\n20 PRINT "ジャンプ前"\n30 GOTO 50\n40 PRINT "ここは飛ばされます"\n50 PRINT "50行目にジャンプ！"',
    tip: '「行番号整理 (RENUM)」を押すと、GOTO の飛び先番号も自動で矛盾なく書き換わります！',
  },
  {
    id: 'GOSUB',
    keyword: 'GOSUB...RETURN',
    aliases: ['GOSUB', 'RETURN'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: 'サブルーチンを呼び出して戻ってくる',
    syntax: 'GOSUB 行番号  ...  RETURN',
    description:
      'よく使う処理をサブルーチンとしてまとめておき、GOSUB で呼び出します。RETURN を実行すると、呼び出した元の行の次へ戻ってきます。',
    params: ['行番号 : サブルーチンの開始行'],
    snippet: ['10 GOSUB 100', '20 END', '100 PRINT "サブルーチン実行!"', '110 RETURN'],
    example: '10 CLS\n20 GOSUB 100\n30 PRINT "戻ってきました！"\n40 END\n100 PRINT "ここはサブルーチン"\n110 BEEP: RETURN',
    tip: 'メイン処理の終わりに END を書いておくと、サブルーチンにそのまま突入するのを防げます。',
  },
  {
    id: 'END',
    keyword: 'END',
    aliases: ['STOP'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: 'プログラムの実行を終了する',
    syntax: 'END',
    description: 'プログラムの実行をそこで終了して READY 状態に戻します。',
    params: ['引数なし'],
    snippet: ['10 END'],
    example: '10 PRINT "おわり！"\n20 END',
    tip: 'サブルーチン (GOSUB) を使うときは、メイン部分の最後に END を置くのが基本です。',
  },
  {
    id: 'PSET',
    keyword: 'PSET',
    aliases: ['PRESET'],
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: '指定した座標 (X, Y) に点を打つ',
    syntax: 'PSET (X, Y), 色コード',
    description:
      'グラフィック画面 (256×192) の座標 (X, Y) に 1 ドットの点を打ちます。星空やドット絵を描く基本命令です。',
    params: ['X : 横座標 (0〜255)', 'Y : 縦座標 (0〜191)', '色コード : 0〜15（省略可）'],
    snippet: ['10 PSET (128, 96), 15'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 FOR I = 1 TO 60\n30 PSET (INT(RND(1)*256), INT(RND(1)*192)), 15\n40 NEXT I',
    tip: 'RND と組み合わせると簡単に夜空の星を描けます！',
  },
  {
    id: 'LINE',
    keyword: 'LINE',
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: '直線や四角形（塗りつぶし可）を描く',
    syntax: 'LINE (X1, Y1)-(X2, Y2), 色 [, B | BF]',
    description:
      '2つの座標を結ぶ直線を描きます。末尾に「, B」を付けると枠だけの四角形、「, BF」を付けると塗りつぶした四角形が描けます。',
    params: ['(X1,Y1)-(X2,Y2) : 始点と終点', '色 : 0〜15', 'B : 枠四角 / BF : 塗りつぶし四角'],
    snippet: ['10 LINE (40, 40)-(216, 150), 7, B'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 LINE (30, 30)-(225, 160), 7, B\n30 LINE (60, 60)-(195, 130), 8, BF',
    tip: 'BF（Box Fill）を使うとゲームのブロックや背景が一瞬で描けます。',
  },
  {
    id: 'CIRCLE',
    keyword: 'CIRCLE',
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: '中心と半径を指定して円を描く',
    syntax: 'CIRCLE (X, Y), 半径, 色コード',
    description: '中心座標 (X, Y) と半径を指定してきれいな円を描きます。',
    params: ['(X, Y) : 中心座標', '半径 : 円の大きさ（ドット）', '色コード : 0〜15'],
    snippet: ['10 CIRCLE (128, 96), 45, 10'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 FOR R = 10 TO 80 STEP 10\n30 CIRCLE (128, 96), R, 7\n40 NEXT R',
    tip: 'PAINT 命令と組み合わせると、描いた円の中を好きな色で塗りつぶせます。',
  },
  {
    id: 'PAINT',
    keyword: 'PAINT',
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: '囲まれた図形の中を塗りつぶす',
    syntax: 'PAINT (X, Y), 塗り色 [, 境界色]',
    description: '指定した座標 (X, Y) から、境界線で囲まれた内側を塗りつぶします。',
    params: ['(X, Y) : 塗り始める内側の点', '塗り色 : 0〜15', '境界色 : 線の色（省略時は塗り色と同じ）'],
    snippet: ['10 PAINT (128, 96), 10, 15'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 CIRCLE (128, 96), 45, 15\n30 PAINT (128, 96), 10, 15',
    tip: 'CIRCLE で枠を描いたあとに、その中心座標で PAINT を呼ぶときれいに塗れます。',
  },
  {
    id: 'BEEP',
    keyword: 'BEEP',
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: 'レトロな「ピッ！」というビープ音を鳴らす',
    syntax: 'BEEP',
    description: 'MSX おなじみの電子音（ビープ音）を 1 回鳴らします。ボタンの反応やクリア音にぴったりです。',
    params: ['引数なし'],
    snippet: ['10 BEEP'],
    example: '10 PRINT "ビープ音を鳴らします！"\n20 BEEP',
    tip: 'もっと本格的なメロディを鳴らしたいときは PLAY 命令を使いましょう。',
  },
  {
    id: 'PLAY',
    keyword: 'PLAY',
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: 'MML（音楽記号）で PSG / MSX-MUSIC (FM) を演奏する',
    syntax: 'PLAY [#1|#2,] "MML文字列" [, "ch2", ...]',
    description:
      'ドレミ（C D E F G A B）をアルファベットで書いて演奏します。通常の PLAY（または PLAY #1）は PSG 3和音、CALL MUSIC 後の PLAY #2 は MSX-MUSIC の FM 音源（最大9和音・@音色・@V音量対応）で演奏します。',
    params: [
      '#1 / #2 : #1=PSG (最大3ch), #2=MSX-MUSIC FM音源 (最大9ch)',
      'C D E F G A B : ドレミファソラシ（#/+で半音上げ、-で半音下げ）',
      'O4 / < / > : オクターブ指定 (1〜8)・上下移動',
      'L4〜L64 : 音の長さ (4=四分, 8=八分, 16=十六分, 24=三連符, 32=三十二分)',
      'T120 / R : テンポ (32〜255) / 休符',
      '@0〜@15 / @V0〜@V127 : FM音源の音色番号 (@13=ベース, @14=リード等) と音量',
    ],
    snippet: ['10 PLAY "T150 O4 L8 CDEFGAB >C"'],
    example: '10 CALL MUSIC (0,0,1,1,1,1,1)\n20 PLAY #2, "T120 @14 @V115 O5 L8 CEG >C4", "T120 @13 @V105 O3 L4 C G C"',
    tip: 'PLAY #2 は複数チャンネルを同時演奏でき、連続した PLAY #2 も自動で順番にキュー再生されます！',
  },
  {
    id: 'CALL MUSIC',
    keyword: 'CALL MUSIC / PLAY #2',
    aliases: ['CALL MUSIC', '_MUSIC', 'MUSIC'],
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: 'MSX-MUSIC (FM音源) を初期化して PLAY #2 で多和音演奏する',
    syntax: 'CALL MUSIC [(ch設定...)]  /  PLAY #2, ch1$, ch2$, ...',
    description:
      'MSX-MUSIC（YM2413 / OPLL 互換 FM 音源）を有効化・初期化します。CALL MUSIC のあとに PLAY #2 を使うと、最大 9 チャンネルの FM 音色（@0〜@15）と細かい音量（@V0〜@V127）でリッチな BGM を演奏できます。',
    params: [
      'CALL MUSIC (...) : FM 音源チャンネルを初期化（_MUSIC(...) でも可）',
      'PLAY #2, A$, B$, ... : 最大 9 チャンネルの MML を同期演奏',
      '@0〜@15 : FM 音色パッチ（@13=シンセベース, @14=リード等）',
      '@V0〜@V127 : FM 音量（0〜127）',
      'M<数値> : エンベロープ周期指定（例: M2000, M3000）',
    ],
    snippet: [
      '10 CALL MUSIC (0,0,1,1,1,1,1)',
      '20 PLAY #2, "T116@14@V120O5L8EF+GA", "T116@13@V110O3L4E B"',
    ],
    example:
      '10 CALL MUSIC (0,0,1,1,1,1,1)\n20 A$="T120@14@V120O5L8EGF+AGBA>C"\n30 B$="T120@13@V110O3L4E B A B"\n40 PLAY #2, A$, B$',
    tip: 'FOR ループ内で PLAY #2 を続けて呼んでも、前のフレーズの終了に合わせてシームレスに連続演奏されます。',
  },
  {
    id: 'PUT KANJI',
    keyword: 'PUT KANJI',
    aliases: ['PUT KANJI', 'PUTKANJI'],
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: 'グラフィック画面に 16×16 漢字ROM文字を描画する',
    syntax: 'PUT KANJI (X, Y), 文字コード [, 色 [, モード]]',
    description:
      'MSX2 の漢字 ROM 機能を使って、SCREEN 5〜8 / 12 などのグラフィック画面の任意座標 (X, Y) に 16×16 ドットの日本語・全角英数字を描画します。文字コードには JIS X 0208（例: &H2343="Ｃ", &H467C="日"）や Shift-JIS コードを指定できます。',
    params: [
      '(X, Y) : 描画開始座標（ピクセル単位）',
      '文字コード : JIS X 0208 / Shift-JIS の 16進コード（例: &H2300+VAL("&H"+A$)）',
      '色 : 描画色コード（省略時は現在の COLOR 前景色）',
      'モード : 0=通常16×16, 1=偶数ライン, 2=奇数ライン（省略可）',
    ],
    snippet: ['10 SCREEN 6: COLOR 3: PUT KANJI (120, 80), &H2343'],
    example:
      '10 SCREEN 6,,0: COLOR=(3,7,7,7): COLOR 3\n20 PUT KANJI (200, 80), &H467C\n30 PUT KANJI (218, 80), &H4B5C\n40 PUT KANJI (236, 80), &H386C',
    tip: 'JIS 第3区（&H2330〜&H237A）は全角の数字・英字です。&H2340 などの未定義コードは空白として扱われます。',
  },
  {
    id: 'RND',
    keyword: 'RND / INT',
    aliases: ['RND', 'INT'],
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: 'サイコロのような乱数と整数化を行う',
    syntax: 'INT(RND(1) * 最大数) + 1',
    description:
      'RND(1) は 0 以上 1 未満のランダムな小数を返します。これに数を掛けて INT() で小数点を切り捨てると、サイコロやおみくじが作れます。',
    params: ['RND(1) : 0.0〜0.999... の乱数', 'INT(X) : X の小数点以下を切り捨て'],
    snippet: ['10 D = INT(RND(1) * 6) + 1', '20 PRINT "サイコロの目:"; D'],
    example: '10 CLS\n20 D = INT(RND(1) * 6) + 1\n30 PRINT "サイコロ:"; D',
    tip: '「INT(RND(1)*6)+1」で 1〜6 の整数、「INT(RND(1)*100)+1」で 1〜100 の整数になります。',
  },
  {
    id: 'BLOAD',
    keyword: 'BLOAD',
    aliases: ['BSAVE'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '仮想ディスクから .BIN マシン語を読み込み・実行する',
    syntax: 'BLOAD "ファイル名.BIN" [, R | , S] [, オフセット]',
    description:
      'ツールバーの「💾 仮想ディスク」から読み込んだ .bin マシン語ファイルを MSX の 64KB RAM（または ,S 指定で VRAM）へ読み込みます。,R を付けると読み込み後に実行アドレスから Z80 マシン語を即実行します。',
    params: ['"ファイル名.BIN" : 仮想ディスク上のファイル名', ',R : 読み込み後に自動実行', ',S : VRAMへ直接読み込み', 'オフセット : 読み込みアドレスの加算値（省略可）'],
    snippet: ['10 BLOAD "DEMO.BIN", R'],
    example: '10 CLS\n20 BLOAD "DEMO.BIN", R\n30 PRINT "マシン語から戻りました！"',
    tip: 'まずは「💾 仮想ディスク」を開いて「テスト用 DEMO.BIN を作成」を押すと、すぐに Z80 マシン語の実行を試せます。',
  },
  {
    id: 'DEFUSR',
    keyword: 'DEFUSR / USR',
    aliases: ['DEFUSR', 'USR', 'POKE', 'PEEK'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: 'Z80 マシン語ルーチンのアドレスを登録して呼び出す',
    syntax: 'DEFUSR[0-9] = アドレス : 結果 = USR[0-9](引数)',
    description:
      'RAM 上の Z80 マシン語ルーチンの開始アドレスを登録（DEFUSR）し、BASIC から引数付きで呼び出します（USR）。MSX BASIC 仕様どおり A=型(整数2), HL=&HF7F6 (DAC先頭), &HF7F8..&HF7F9 (DAC+2) に16ビット整数引数が渡され、RET 後の &HF7F8..&HF7F9 の値が返ります。',
    params: ['アドレス : &HC000 などの16進/10進アドレス', '引数 : 16ビット整数（A=2, HL=&HF7F6, &HF7F8..&HF7F9 へ渡される）', '戻り値 : &HF7F8..&HF7F9 (DAC+2) の16ビット整数値'],
    snippet: ['10 DEFUSR = &HC000', '20 PRINT USR(21)'],
    example: '10 CLS\n20 FOR I=0 TO 7:READ D:POKE &HC000+I,D:NEXT\n30 DATA &H2A,&HF8,&HF7,&H29,&H22,&HF8,&HF7,&HC9\n40 DEFUSR = &HC000\n50 PRINT "21 x 2 ="; USR(21)',
    tip: 'DAC+2 (&HF7F8) から引数を読み、2倍して書き戻すマシン語 (LD HL,(&HF7F8) / ADD HL,HL / LD (&HF7F8),HL / RET) の例です！',
  },
];

export const SAMPLES: SampleProgram[] = [
  {
    id: 'hello',
    title: 'Hello MSX（はじめの一歩）',
    shortLabel: 'Hello MSX',
    level: '初級',
    description: '画面クリア、文字表示、色変更、ビープ音の基本を学びます。',
    code: [
      '10 REM === HELLO MSX ===',
      '20 SCREEN 0',
      '30 COLOR 15, 4, 4',
      '40 CLS',
      '50 LOCATE 5, 3',
      '60 PRINT "=== レトロBASIC道場 ==="',
      '70 LOCATE 4, 6',
      '80 PRINT "HELLO MSX BASIC WORLD!"',
      '90 LOCATE 4, 9',
      '100 FOR I = 1 TO 3',
      '110 PRINT "★ ステップ "; I; " クリア!"',
      '120 NEXT I',
      '130 BEEP',
      '140 LOCATE 4, 15',
      '150 PRINT "左のコードを変えて遊ぼう!"',
    ].join('\n'),
  },
  {
    id: 'omikuji',
    title: 'おみくじ占い（乱数とIF分岐）',
    shortLabel: 'おみくじ',
    level: '初級',
    description: 'RND と INT でランダムな運勢を決め、IF...THEN で結果を表示します。',
    code: [
      '10 REM === MSX おみくじ ===',
      '20 SCREEN 0: COLOR 15, 4, 4: CLS',
      '30 PRINT "★ MSX おみくじ占い ★"',
      '40 PRINT "----------------------"',
      '50 R = INT(RND(1) * 4) + 1',
      '60 PRINT "今日のあなたの運勢は..."',
      '70 PRINT ""',
      '80 IF R = 1 THEN GOTO 130',
      '90 IF R = 2 THEN GOTO 150',
      '100 IF R = 3 THEN GOTO 170',
      '110 PRINT "【吉】コツコツ学ぶと吉！"',
      '120 GOTO 190',
      '130 PRINT "【大吉】最高のコードが書ける日！"',
      '140 PLAY "T180 O5 L16 CEG>C": GOTO 190',
      '150 PRINT "【中吉】新しい命令をマスター！"',
      '160 BEEP: GOTO 190',
      '170 PRINT "【小吉】デバッグ力がアップ！"',
      '180 BEEP',
      '190 PRINT ""',
      '200 PRINT "もう一度「実行」で引き直せます"',
    ].join('\n'),
  },
  {
    id: 'guess',
    title: '数当てゲーム（INPUT対話）',
    shortLabel: '数当て',
    level: '中級',
    description: 'INPUT で数字を入力し、1〜10 の秘密の数字を当てるミニゲームです。',
    code: [
      '10 REM === 数当てゲーム ===',
      '20 SCREEN 0: COLOR 15, 1, 4: CLS',
      '30 ANS = INT(RND(1) * 10) + 1',
      '40 TRY = 0',
      '50 PRINT "1〜10の秘密の数を当てよう!"',
      '60 TRY = TRY + 1',
      '70 INPUT "予想の数(1-10)"; G',
      '80 IF G = ANS THEN GOTO 120',
      '90 IF G < ANS THEN PRINT "もっと大きいよ!"',
      '100 IF G > ANS THEN PRINT "もっと小さいよ!"',
      '110 GOTO 60',
      '120 PRINT "せいかい!! "; TRY; "回で当たった!"',
      '130 PLAY "T160 O4 L8 CEG >C4"',
      '140 END',
    ].join('\n'),
  },
  {
    id: 'graphics',
    title: 'カラフル図形アート（SCREEN 2）',
    shortLabel: 'カラフル図形',
    level: '中級',
    description: 'SCREEN 2 で星空・四角・同心円・塗りつぶしを描画します。',
    code: [
      '10 REM === カラフル図形アート ===',
      '20 SCREEN 2: COLOR 15, 1, 1: CLS',
      '30 FOR I = 1 TO 45',
      '40 PSET (INT(RND(1)*256), INT(RND(1)*192)), 15',
      '50 NEXT I',
      '60 LINE (16, 16)-(240, 176), 7, B',
      '70 CIRCLE (128, 96), 54, 10',
      '80 PAINT (128, 96), 4, 10',
      '90 FOR R = 10 TO 46 STEP 9',
      '100 CIRCLE (128, 96), R, 7',
      '110 NEXT R',
      '120 LINE (104, 78)-(152, 114), 8, BF',
      '130 LOCATE 7, 1: PRINT "MSX GRAPHICS ART!"',
      '140 BEEP',
    ].join('\n'),
  },
  {
    id: 'music',
    title: 'レトロ効果音＆チップチューン',
    shortLabel: 'レトロ音',
    level: '初級',
    description: 'PLAY 命令の MML で 8bit ファンファーレとメロディを演奏します。',
    code: [
      '10 REM === レトロ効果音 ===',
      '20 SCREEN 2: COLOR 15, 4, 4: CLS',
      '30 LOCATE 5, 2: PRINT "MSX PSG サウンドテスト"',
      '40 LINE (20, 40)-(236, 155), 11, B',
      '50 LOCATE 5, 7: PRINT "♪ ドレミファソラシド"',
      '60 PLAY "T160 O4 L8 CDEFGAB >C4"',
      '70 CIRCLE (80, 120), 20, 7',
      '80 CIRCLE (128, 120), 20, 10',
      '90 CIRCLE (176, 120), 20, 8',
      '100 LOCATE 5, 10: PRINT "♪ クリアファンファーレ!"',
      '110 PLAY "T175 O4 L16 CEG >C8 <G8 >C4"',
      '120 LOCATE 5, 20: PRINT "MMLを書き換えて作曲しよう!"',
    ].join('\n'),
  },
  {
    id: 'msx2demo',
    title: 'MSX2+ / turbo R 機能デモ (BASIC 2.0〜4.1)',
    shortLabel: 'MSX2+デモ',
    level: '上級',
    description: 'SET CPU、SCREEN 5、COLOR=(p,r,g,b)、DRAW、COPY など BASIC 2.0〜4.1 の拡張命令を体験します。',
    code: [
      '10 REM === MSX2+ / turbo R DEMO ===',
      '20 SET CPU 2',
      '30 SCREEN 5: COLOR 15, 1, 1: CLS',
      '40 COLOR=(10, 7, 5, 1): COLOR=(7, 1, 7, 7)',
      '50 LINE (10, 10)-(245, 200), 7, B',
      '60 PSET (128, 70), 10',
      '70 DRAW "C10 S6 F10 L20 E10"',
      '80 CIRCLE (128, 125), 32, 11, 0, 6.28, 0.7',
      '90 COPY (96, 50)-(160, 95) TO (24, 130)',
      '100 COPY (96, 50)-(160, 95) TO (168, 130)',
      '110 LOCATE 4, 2: PRINT "MSX BASIC 4.1 TURBO R!"',
      '120 LOCATE 4, 21: PRINT "HEX:"; HEX$(255); " BIN:"; BIN$(10)',
      '130 BEEP',
    ].join('\n'),
  },
];

export const EXTENDED_COMMANDS: CommandDoc[] = [
  {
    id: 'DIM',
    keyword: 'DIM',
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '配列変数（たくさんの値をまとめて扱う箱）を宣言する',
    syntax: 'DIM 配列名(要素数 [, 要素数 ...])',
    description:
      '同じ種類のデータを番号付きでまとめて管理する配列変数を用意します。MSX BASIC では 0 から指定した数までの添字が使えます。',
    params: ['配列名 : A, X, N$ など', '要素数 : 最大の添字番号（0〜指定値）'],
    snippet: ['10 DIM X(10), Y(10)'],
    example: '10 DIM A(5)\n20 FOR I = 0 TO 5: A(I) = I * 10: NEXT I\n30 PRINT A(3)',
    tip: '10個を超える配列を使うときは、あらかじめ DIM で宣言しておく必要があります。',
  },
  {
    id: 'DATA',
    keyword: 'DATA / READ / RESTORE',
    aliases: ['DATA', 'READ', 'RESTORE'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: 'プログラム内に埋め込んだデータを順番に読み込む',
    syntax: 'DATA 値1, 値2, ...  /  READ 変数  /  RESTORE [行番号]',
    description:
      'DATA 行に並べて書いた数値や文字列を、READ 命令で先頭から順に変数へ読み込みます。RESTORE を使うと読み込み位置を先頭や指定行に戻せます。',
    params: ['DATA : カンマ区切りで値を記述', 'READ : 次のデータを変数へ読み込む', 'RESTORE : 読み込み位置を戻す'],
    snippet: ['10 READ A, B: PRINT A; B', '20 DATA 100, 200'],
    example: '10 FOR I = 1 TO 3\n20 READ N$\n30 PRINT I; ":"; N$\n40 NEXT I\n50 DATA "MSX", "BASIC", "Z80"',
    tip: '3D座標データやマップデータ、マシン語のバイト列を埋め込むときの定番テクニックです。',
  },
  {
    id: 'CLEAR',
    keyword: 'CLEAR',
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '変数を初期化し、文字列領域やマシン語用メモリ上限を設定する',
    syntax: 'CLEAR [文字列領域サイズ [, 上限アドレス]]',
    description:
      'すべての変数を 0 または空文字に初期化します。第2引数で BASIC が使うメモリの上限を指定すると、その上にマシン語 (.BIN) を安全に配置できます。',
    params: ['文字列領域サイズ : 省略可 (例: 200)', '上限アドレス : &HD000 など（マシン語領域の保護）'],
    snippet: ['10 CLEAR 200, &HD000'],
    example: '10 CLEAR 200, &HCFFF\n20 PRINT "変数とメモリ領域を初期化しました"',
    tip: 'BLOAD でマシン語を読み込む前に CLEAR 200, &HBFFF のように領域を確保するのが MSX の定石です。',
  },
  {
    id: 'DEFINT',
    keyword: 'DEFINT / DEFSNG / DEFDBL / DEFSTR',
    aliases: ['DEFINT', 'DEFSNG', 'DEFDBL', 'DEFSTR'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '変数の頭文字ごとに型（整数・小数・文字列）をまとめて指定する',
    syntax: 'DEFINT 文字範囲 (例: DEFINT A-Z)',
    description:
      '指定したアルファベットで始まる変数を、型記号 (%, !, #, $) なしで整数型や文字列型として扱えるようにします。整数化すると計算が高速になります。',
    params: ['DEFINT : 整数型 (%)', 'DEFSNG / DEFDBL : 実数型', 'DEFSTR : 文字列型 ($)'],
    snippet: ['10 DEFINT A-Z'],
    example: '10 DEFINT A-Z\n20 A = 5 / 2\n30 PRINT "整数計算:"; A',
    tip: 'ゲームや3D描画の高速化では、プログラム先頭に DEFINT A-Z を書くのが定番です。',
  },
  {
    id: 'DRAW',
    keyword: 'DRAW',
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: 'コマンド文字列（タートルグラフィック）で図形を描く',
    syntax: 'DRAW "コマンド文字列"',
    description:
      'U(上)・D(下)・L(左)・R(右)・E/F/G/H(斜め) などの文字を並べて、ペンの動きで連続した線画を描きます。C で色、S で拡大率、M で座標移動ができます。',
    params: ['U/D/L/R n : 上下左右へ線を描く', 'E/F/G/H n : 斜め4方向', 'C n : 色 / S n : 倍率 / BM x,y : 描かずに移動'],
    snippet: ['10 DRAW "C15 S4 R10 D10 L10 U10"'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 PSET (128, 96), 10\n30 DRAW "C10 S6 F10 L20 E10"',
    tip: '星形や矢印、アイコンなどのベクター図形を短い文字列で表現できます。',
  },
  {
    id: 'COPY',
    keyword: 'COPY',
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: 'グラフィック画面の矩形領域を別位置・別ページへ高速コピーする',
    syntax: 'COPY (X1, Y1)-(X2, Y2) [, 元ページ] TO (X3, Y3) [, 先ページ [, 論理演算]]',
    description:
      'SCREEN 5 以降の MSX2 グラフィック画面で、指定した四角い範囲の絵を別の座標や画面ページへ高速に転送します。',
    params: ['(X1,Y1)-(X2,Y2) : コピー元の範囲', 'TO (X3,Y3) : コピー先の左上座標', 'PSET / TIMP / AND / OR / XOR : 合成方法'],
    snippet: ['10 COPY (0, 0)-(31, 31) TO (64, 64)'],
    example: '10 SCREEN 5: COLOR 15, 1, 1: CLS\n20 CIRCLE (40, 40), 20, 10\n30 COPY (16, 16)-(64, 64) TO (120, 40)',
    tip: '裏ページ（ページ1）に描いた絵を表ページ（ページ0）へ転送するとチラつきのないアニメが作れます。',
  },
  {
    id: 'SET',
    keyword: 'SET (PAGE / CPU / ADJUST / SCREEN)',
    aliases: ['SET', 'SET PAGE', 'SET CPU', 'SET ADJUST', 'SET SCREEN', 'SET BEEP'],
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '表示ページ切替や CPU モードなど MSX2 / turbo R 拡張設定を行う',
    syntax: 'SET PAGE 表示ページ [, 描画ページ]  /  SET CPU モード',
    description:
      'MSX2 以降の画面ページ切り替え (SET PAGE) や、MSX turbo R の R800 高速モード切り替え (SET CPU 1/2) などのシステム設定を行います。',
    params: ['SET PAGE d, a : 表示ページと描画ページを指定', 'SET CPU 0/1/2 : Z80 / R800切替'],
    snippet: ['10 SET PAGE 0, 1'],
    example: '10 SCREEN 5: COLOR 15, 1, 1: CLS\n20 SET CPU 2\n30 PRINT "MSX2 / turbo R 設定完了"',
    tip: 'SET PAGE で裏ページに描画してから表ページへ切り替えると、滑らかなダブルバッファ描画ができます。',
  },
  {
    id: 'VPOKE',
    keyword: 'VPOKE / VPEEK',
    aliases: ['VPOKE', 'VPEEK'],
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: 'VRAM（ビデオメモリ）へ直接バイトを書き込む・読み出す',
    syntax: 'VPOKE アドレス, 値  /  V = VPEEK(アドレス)',
    description:
      'VDP のビデオメモリ (VRAM) の指定番地に 0〜255 の値を直接書き込んだり、読み出したりします。キャラクタパターン書き換えや高速描画に使います。',
    params: ['アドレス : VRAM アドレス (0〜&H3FFF など)', '値 : 書き込むバイト値 (0〜255)'],
    snippet: ['10 VPOKE &H1800, 65'],
    example: '10 SCREEN 1: CLS\n20 VPOKE &H1800, 65\n30 PRINT "VRAM先頭の値:"; VPEEK(&H1800)',
    tip: 'SCREEN 1 のネームテーブル (&H1800〜) やパターンテーブルを直接書き換えると高速に表示できます。',
  },
  {
    id: 'SPRITE',
    keyword: 'SPRITE$ / PUT SPRITE',
    aliases: ['SPRITE$', 'SPRITE', 'PUT SPRITE', 'PUT'],
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: 'スプライト（動くキャラ絵）を定義して画面に表示する',
    syntax: 'SPRITE$(番号) = パターン文字列  /  PUT SPRITE 面, (X, Y), 色, パターン番号',
    description:
      '背景と重ねて滑らかに動かせるスプライトの絵柄を定義し (SPRITE$)、好きな座標へ表示します (PUT SPRITE)。',
    params: ['番号 : パターン番号', '面 : スプライトプレーン (0〜31)', '(X, Y) : 表示座標', '色 : 0〜15'],
    snippet: ['10 PUT SPRITE 0, (120, 90), 15, 0'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 SPRITE$(0) = STRING$(8, 255)\n30 PUT SPRITE 0, (120, 90), 10, 0',
    tip: 'SCREEN 2, 2 のように第2引数で 16×16 サイズのスプライトも使えます。',
  },
  {
    id: 'SOUND',
    keyword: 'SOUND',
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: 'PSG 音源レジスタへ直接値を書いて効果音を作る',
    syntax: 'SOUND レジスタ番号, 値',
    description:
      'MSX の PSG (AY-3-8910) 音源チップのレジスタ (0〜13) に値を直接書き込み、爆発音やレーザー音などの効果音を作ります。',
    params: ['レジスタ番号 : 0〜13 (0-5:音程, 6:ノイズ, 7:ミキサー, 8-10:音量)', '値 : 0〜255'],
    snippet: ['10 SOUND 7, &B10111110: SOUND 0, 120: SOUND 8, 12'],
    example: '10 SOUND 7, &B10111110\n20 SOUND 8, 12\n30 FOR F = 60 TO 240 STEP 10: SOUND 0, F: NEXT F\n40 SOUND 8, 0',
    tip: '音を止めるときは音量レジスタ (8〜10) に 0 を書き込みます。',
  },
  {
    id: 'STICK',
    keyword: 'STICK / STRIG',
    aliases: ['STICK', 'STRIG'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: 'カーソルキーやジョイスティックの方向・ボタン状態を読む',
    syntax: 'D = STICK(番号)  /  B = STRIG(番号)',
    description:
      'STICK(0) はカーソルキー（1=上, 3=右, 5=下, 7=左, 0=ニュートラル）、STRIG(0) はスペースキー（-1=押下, 0=離上）の状態を返します。',
    params: ['番号 : 0=キーボード, 1=ジョイスティック1', 'STICK戻り値 : 0〜8 (1=上, 3=右, 5=下, 7=左)', 'STRIG戻り値 : -1(押下) / 0(未押下)'],
    snippet: ['10 D = STICK(0): IF STRIG(0) THEN BEEP'],
    example: '10 CLS: X = 15: Y = 10\n20 D = STICK(0)\n30 IF D = 3 THEN X = X + 1\n40 IF D = 7 THEN X = X - 1\n50 LOCATE X, Y: PRINT "@": GOTO 20',
    tip: 'リアルタイムのアクションゲームを作るときの必須関数です。',
  },
  {
    id: 'INKEY$',
    keyword: 'INKEY$',
    aliases: ['INKEY$'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '押されているキーを待たずに 1 文字取得する',
    syntax: 'K$ = INKEY$',
    description:
      'キーボードバッファから 1 文字だけ即座に読み取ります。キーが押されていなければ空文字 "" を返すため、プログラムを止めずにキー入力を監視できます。',
    params: ['戻り値 : 押された文字（未入力なら ""）'],
    snippet: ['10 K$ = INKEY$: IF K$ = "" THEN 10'],
    example: '10 PRINT "何かキーを押してください..."\n20 K$ = INKEY$: IF K$ = "" THEN 20\n30 PRINT "押されたキー: "; K$',
    tip: 'INPUT と違い Enter キーを待たないので、タイトル画面の「PRESS ANY KEY」に最適です。',
  },
  {
    id: 'WIDTH',
    keyword: 'WIDTH',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: 'テキスト画面の 1 行あたりの文字数（桁数）を設定する',
    syntax: 'WIDTH 文字数',
    description:
      'SCREEN 0 では最大 40（MSX2 は 80）、SCREEN 1 では最大 32 文字まで 1 行の表示幅を変更できます。',
    params: ['文字数 : 1〜32 / 40 / 80'],
    snippet: ['10 WIDTH 32'],
    example: '10 SCREEN 0: WIDTH 40: CLS\n20 PRINT "1行40文字モードで表示しています"',
    tip: 'SCREEN 1 の標準幅は 32 文字、SCREEN 0 の標準幅は 40 文字です。',
  },
  {
    id: 'KEY',
    keyword: 'KEY',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: 'ファンクションキー表示の ON/OFF や割り当てを設定する',
    syntax: 'KEY OFF  /  KEY ON  /  KEY 番号, "文字列"',
    description:
      '画面最下行のファンクションキーガイドを表示/非表示にしたり、F1〜F10 に好きな文字列を割り当てます。',
    params: ['KEY OFF : 下部ガイドを非表示', 'KEY ON : 表示', 'KEY n, "文字列" : 割り当て変更'],
    snippet: ['10 KEY OFF'],
    example: '10 SCREEN 1: KEY OFF: CLS\n20 PRINT "ファンクションキー表示をオフにしました"',
    tip: 'ゲーム画面を広く使いたいときは最初に KEY OFF を書くのが定番です。',
  },
  {
    id: 'ON',
    keyword: 'ON ... GOTO / GOSUB',
    aliases: ['ON', 'ON ERROR'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '式の値 (1, 2, 3...) に応じてジャンプ先を切り替える',
    syntax: 'ON 式 GOTO 行1, 行2, ...  /  ON 式 GOSUB 行1, 行2, ...',
    description:
      '式の値が 1 なら 1 番目の行番号、2 なら 2 番目の行番号へジャンプします。メニュー分岐や状態遷移をすっきり書けます。',
    params: ['式 : 1, 2, 3... の分岐番号', '行1, 行2, ... : 分岐先の行番号リスト'],
    snippet: ['10 ON N GOTO 100, 200, 300'],
    example: '10 N = INT(RND(1) * 2) + 1\n20 ON N GOTO 100, 200\n100 PRINT "1番！": END\n200 PRINT "2番！": END',
    tip: '値が 0 やリスト数を超える場合はジャンプせず次の行へ進みます。',
  },
  {
    id: 'SWAP',
    keyword: 'SWAP',
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '2つの変数の値を入れ替える',
    syntax: 'SWAP 変数1, 変数2',
    description: '同じ型の2つの変数の中身を 1 命令で簡単に入れ替えます。並べ替え（ソート）などで便利です。',
    params: ['変数1, 変数2 : 値を交換する同じ型の変数'],
    snippet: ['10 SWAP A, B'],
    example: '10 A = 10: B = 20\n20 SWAP A, B\n30 PRINT "A="; A; " B="; B',
    tip: '一時変数 (T = A: A = B: B = T) を書かずに済む便利な命令です。',
  },
  {
    id: 'TIME',
    keyword: 'TIME',
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: '経過時間タイマーの読み取り・リセットを行う',
    syntax: 'T = TIME  /  TIME = 0',
    description:
      '垂直同期 (1/60秒) ごとにカウントアップされるシステムタイマーの値を読み取ったり、0 にリセットしたりします。',
    params: ['TIME : 現在のカウント値 (60 で約1秒)', 'TIME = 0 : タイマーをリセット'],
    snippet: ['10 TIME = 0', '20 IF TIME < 60 THEN 20'],
    example: '10 TIME = 0\n20 PRINT "1秒待ちます..."\n30 IF TIME < 60 THEN 30\n40 PRINT "1秒経過！"',
    tip: 'ゲームの制限時間やフレーム同期（ウェイト）に使えます。',
  },
  {
    id: 'GET_TIME',
    keyword: 'GET TIME / GET DATE',
    aliases: ['GET TIME', 'GETTIME', 'GET DATE', 'GETDATE'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '現在の時刻や日付を文字列変数に取得する (MSX2)',
    syntax: 'GET TIME 変数$  /  GET DATE 変数$',
    description:
      'MSX2 の時計機能から現在のローカル時刻（"HH:MM:SS" 形式）または日付（"YY/MM/DD" 形式）を読み取り、指定した文字列変数へ代入します。スペースを省いた GETTIME / GETDATE 記法にも対応します。',
    params: [
      '変数$ : 取得結果を受け取る文字列変数（例: T$, D$）',
      'GET TIME : 24時間制の時刻（例 "19:31:44"）を代入',
      'GET DATE : 西暦下2桁/月/日（例 "26/12/16"）を代入',
    ],
    snippet: ['10 GET TIME T$: PRINT T$', '20 GET DATE D$: PRINT D$'],
    example:
      '10 GET DATE D$: GET TIME T$\n20 PRINT "DATE: "; D$\n30 PRINT "TIME: "; T$',
    tip: 'MID$(T$,1,2) で時、MID$(T$,4,2) で分、MID$(T$,7,2) で秒を取り出せます。ON INTERVAL=60 GOSUB と組み合わせるとデジタル時計が作れます。',
  },
  {
    id: 'OUT',
    keyword: 'OUT / INP',
    aliases: ['OUT', 'INP'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: 'I/O ポートへ直接出力・入力する',
    syntax: 'OUT ポート番号, 値  /  V = INP(ポート番号)',
    description: 'Z80 の I/O ポートへ直接 1 バイトを出力 (OUT) または入力 (INP) します。VDP や PSG の直接制御に使われます。',
    params: ['ポート番号 : 0〜255 (&H98=VDP など)', '値 : 出力するバイト値 (0〜255)'],
    snippet: ['10 OUT &H98, 65'],
    example: '10 PRINT "I/O ポート読み込み:"; INP(&HA9)',
    tip: 'ハードウェアを直接制御する上級者向け命令です。',
  },
  {
    id: 'CALL',
    keyword: 'CALL',
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '拡張コマンド（拡張 ROM / 機能）を呼び出す',
    syntax: 'CALL コマンド名 [(引数)]',
    description: 'MSX の拡張 ROM や追加機能が提供する拡張コマンドを呼び出します。「_コマンド名」の省略記法もあります。',
    params: ['コマンド名 : 呼び出す拡張命令名'],
    snippet: ['10 CALL SYSTEM'],
    example: '10 REM 拡張コマンド呼び出しの例\n20 PRINT "CALL で拡張機能を呼び出せます"',
    tip: 'MSX-MUSIC の CALL MUSIC、漢字 ROM の CALL KANJI、MSX turbo R の CALL PAUSE や CALL TURBO などが有名です。',
  },
  {
    id: 'CALL PAUSE',
    keyword: 'CALL PAUSE / _PAUSE',
    aliases: ['CALL PAUSE', '_PAUSE', 'PAUSE'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '指定した時間（1/60秒単位）だけ実行を一時停止する',
    syntax: 'CALL PAUSE [時間]  /  _PAUSE [時間]',
    description:
      'MSX-BASIC 4.0/4.1（MSX turbo R）の拡張命令です。指定したティック数（1 ティック = 1/60 秒・NTSC）だけプログラムの実行を一時停止してから次の命令へ進みます。引数を省略した場合は 60 ティック（約 1 秒）待機します。',
    params: ['時間 : 待機するティック数（0〜65535、60 で約 1 秒・100 で約 1.67 秒。括弧付き CALL PAUSE(100) も可）'],
    snippet: ['10 PRINT "WAIT..."', '20 CALL PAUSE 60', '30 PRINT "DONE!"'],
    example:
      '10 PRINT "MSX-BASIC Ver.4.1 TEST"\n20 CALL PAUSE 100\n30 PRINT "WAIT FINISHED"',
    tip: '「_PAUSE 60」のようにアンダースコア省略記法でも同じ動作になります。待機中でも STOP ボタンでいつでも中断できます。',
  },
  {
    id: 'MATH_TRIG',
    keyword: 'SIN / COS / TAN / SQR / ABS',
    aliases: ['SIN', 'COS', 'TAN', 'ATN', 'SQR', 'ABS', 'SGN', 'EXP', 'LOG', 'FIX', 'CINT'],
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: '三角関数・平方根・絶対値などの数学関数を計算する',
    syntax: 'SIN(ラジアン) / COS(ラジアン) / SQR(X) / ABS(X)',
    description:
      '円運動や3D回転の計算に使う三角関数 (SIN, COS, TAN, ATN) や、平方根 (SQR)、絶対値 (ABS)、符号 (SGN) などの数学関数です。',
    params: ['ラジアン : 角度（度 × 3.14159 / 180）', 'X : 計算対象の数値'],
    snippet: ['10 X = 128 + COS(A) * 50: Y = 96 + SIN(A) * 50'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 FOR A = 0 TO 6.28 STEP 0.1\n30 PSET (128 + COS(A)*60, 96 + SIN(A)*60), 15\n40 NEXT A',
    tip: 'SIN と COS の角度は「度」ではなく「ラジアン（1周 = 2π ≒ 6.283）」で指定します。',
  },
  {
    id: 'STR_FUNCS',
    keyword: 'CHR$ / ASC / MID$ / LEFT$ / RIGHT$ / LEN',
    aliases: ['CHR$', 'ASC', 'MID$', 'LEFT$', 'RIGHT$', 'LEN', 'STRING$', 'SPACE$', 'STR$', 'VAL', 'INSTR'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: '文字列の切り出し・長さ取得・文字コード変換を行う',
    syntax: 'CHR$(コード) / LEFT$(S$, N) / MID$(S$, 位置, 長さ) / LEN(S$)',
    description:
      '文字コードから1文字を作る CHR$、文字列の一部を取り出す LEFT$/RIGHT$/MID$、長さを調べる LEN、数値と文字列を変換する STR$/VAL などの文字列関数です。',
    params: ['S$ : 対象の文字列', 'N : 文字数', 'コード : 0〜255 の文字コード'],
    snippet: ['10 PRINT LEFT$("MSX BASIC", 3); " "; CHR$(65)'],
    example: '10 S$ = "MSX BASIC"\n20 PRINT "長さ:"; LEN(S$)\n30 PRINT "先頭3文字:"; LEFT$(S$, 3)\n40 PRINT "コード65:"; CHR$(65)',
    tip: 'CHR$(12) で画面消去、CHR$(7) でビープ音など、制御コードの出力にもよく使われます。',
  },
  {
    id: 'HEX_BIN',
    keyword: 'HEX$ / BIN$ / OCT$',
    aliases: ['HEX$', 'BIN$', 'OCT$'],
    category: 'sound',
    categoryLabel: '音・計算',
    shortDesc: '数値を 16進数・2進数・8進数の文字列に変換する',
    syntax: 'HEX$(数値)  /  BIN$(数値)  /  OCT$(数値)',
    description:
      '10進数の数値を 16進数 (HEX$) や 2進数 (BIN$) の文字列にして表示します。メモリアドレスやビットパターンの確認に便利です。',
    params: ['数値 : 変換したい整数値'],
    snippet: ['10 PRINT "HEX:"; HEX$(255); " BIN:"; BIN$(10)'],
    example: '10 N = 255\n20 PRINT "10進:"; N; " 16進:"; HEX$(N); " 2進:"; BIN$(N)',
    tip: 'BASIC で 16進数を直接書くときは &HFF、2進数は &B1010 のように記述します。',
  },
  {
    id: 'POINT',
    keyword: 'POINT',
    category: 'graphics',
    categoryLabel: 'グラフィック',
    shortDesc: '指定した座標 (X, Y) のドットの色コードを読み取る',
    syntax: 'C = POINT(X, Y)',
    description: 'グラフィック画面の座標 (X, Y) に描かれている点の色番号 (0〜15) を取得します。壁との当たり判定にも使えます。',
    params: ['(X, Y) : 調べたいドット座標'],
    snippet: ['10 C = POINT(X, Y)'],
    example: '10 SCREEN 2: COLOR 15, 1, 1: CLS\n20 PSET (100, 100), 10\n30 PRINT "色番号:"; POINT(100, 100)',
    tip: '描画した背景の色をそのまま当たり判定に使えるのがレトロゲームの面白いところです。',
  },
  {
    id: 'BASE',
    keyword: 'BASE',
    category: 'display',
    categoryLabel: '画面・表示',
    shortDesc: '各 SCREEN モードの VRAM テーブル先頭アドレスを取得・変更する',
    syntax: 'A = BASE(番号)  /  BASE(番号) = アドレス',
    description:
      '現在の SCREEN モードにおけるネームテーブル・カラーテーブル・パターンテーブルなどの VRAM 先頭アドレスを調べたり変更したりします。',
    params: ['番号 : 0〜19 (画面モード×5 + テーブル番号)'],
    snippet: ['10 PRINT HEX$(BASE(5))'],
    example: '10 SCREEN 1: CLS\n20 PRINT "NAME TABLE: &H"; HEX$(BASE(5))',
    tip: 'VPOKE で VRAM を直接操作するとき、BASE() でテーブル位置を調べると確実です。',
  },
  {
    id: 'DEF_FN',
    keyword: 'DEF FN',
    aliases: ['DEF FN', 'DEF', 'DEFFN'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: 'オリジナルの計算関数を定義する',
    syntax: 'DEF FN関数名(引数) = 計算式',
    description: 'よく使う計算式に名前を付けて関数として定義し、FN関数名(値) で何度でも呼び出せます。',
    params: ['関数名 : 任意の関数名', '引数 : 受け取る変数', '計算式 : 戻り値を求める式'],
    snippet: ['10 DEF FNSQ(X) = X * X', '20 PRINT FNSQ(5)'],
    example: '10 DEF FNSQ(X) = X * X\n20 FOR I = 1 TO 5: PRINT I; "の2乗="; FNSQ(I): NEXT I',
    tip: '同じ計算を何度も書くときに使うとコードがすっきりします。',
  },
  {
    id: 'WHILE',
    keyword: 'WHILE...WEND',
    aliases: ['WHILE', 'WEND'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '条件が成り立つあいだ処理を繰り返す',
    syntax: 'WHILE 条件 ... WEND',
    description: 'WHILE の後ろの条件が成り立つ（真）あいだ、WEND までの処理をくり返し実行します。',
    params: ['条件 : 繰り返す条件式（例: I < 10）'],
    snippet: ['10 I = 1', '20 WHILE I <= 5', '30 PRINT I: I = I + 1', '40 WEND'],
    example: '10 CLS: I = 1\n20 WHILE I <= 5\n30 PRINT "カウント:"; I\n40 I = I + 1\n50 WEND',
    tip: '回数が決まっていないループでは FOR...NEXT より WHILE...WEND が見やすくなります。',
  },
  {
    id: 'WAIT',
    keyword: 'WAIT',
    aliases: ['WAIT'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: 'I/Oポートが特定のビット状態になるまで待機する',
    syntax: 'WAIT ポート番号, マスク [, XOR値]',
    description: '指定した I/O ポートの値を読み取り、条件を満たすビットが立つまでプログラムを一時停止します。',
    params: ['ポート番号 : 監視するI/Oポート', 'マスク : 判定するビットマスク', 'XOR値 : 反転マスク（省略可）'],
    snippet: ['10 WAIT &H99, 128'],
    example: '10 PRINT "WAIT はハードウェアI/Oの同期待機に使われます"',
    tip: 'VDP や周辺機器のステータス待ちで使われるハードウェア寄り命令です。',
  },
  {
    id: 'VDP',
    keyword: 'VDP',
    aliases: ['VDP'],
    category: 'graphics',
    categoryLabel: '画面・グラフィックス',
    shortDesc: 'VDPレジスタの値を読み書きする（MSX2）',
    syntax: 'VDP(レジスタ番号) = 値  /  A = VDP(番号)',
    description: 'MSX の画面描画チップ（VDP）のレジスタを直接設定・参照します。表示行数やスクロール、スプライト設定などを細かく制御できます。',
    params: ['レジスタ番号 : 書き込みレジスタ (0〜23等) / ステータス (-1〜-9)'],
    snippet: ['10 VDP(9) = VDP(9) OR 128'],
    example: '10 SCREEN 5: CLS\n20 PRINT "VDP(0)="; VDP(0)',
    tip: 'VDP(9) で212ライン表示、VDP(23) で縦スクロールなど MSX2 特有の演出に使います。',
  },
  {
    id: 'OPEN',
    keyword: 'OPEN / CLOSE',
    aliases: ['OPEN', 'CLOSE'],
    category: 'io',
    categoryLabel: '入力・変数',
    shortDesc: 'ファイルやデバイスを開いて読み書き・終了する',
    syntax: 'OPEN "ファイル名" FOR INPUT/OUTPUT AS #番号  /  CLOSE #番号',
    description: '仮想ディスク上のファイルや画面デバイス（GRP: など）を開き、PRINT# や INPUT# でデータを読み書きします。使い終わったら CLOSE で閉じます。',
    params: ['ファイル名 : 対象ファイル名や "GRP:"', 'FOR INPUT / OUTPUT : 読込または書込モード', '#番号 : ファイル番号 (1〜)'],
    snippet: ['10 OPEN "GRP:" AS #1', '20 PRINT #1, "HELLO"', '30 CLOSE #1'],
    example: '10 SCREEN 2: CLS\n20 OPEN "GRP:" AS #1\n30 PRESET (40, 80): PRINT #1, "GRAPHIC TEXT!"\n40 CLOSE #1',
    tip: 'OPEN "GRP:" を使うとグラフィック画面の好きな座標に文字を描画できます。',
  },
  {
    id: 'LOAD',
    keyword: 'LOAD / SAVE / RUN / MERGE',
    aliases: ['LOAD', 'SAVE', 'RUN', 'MERGE', 'FILES'],
    category: 'control',
    categoryLabel: '制御・分岐',
    shortDesc: '仮想ディスクのBASICプログラムを読み込み・実行・結合する',
    syntax: 'RUN "FILE.BAS"  /  LOAD "FILE.BAS"  /  MERGE "FILE.BAS"',
    description: '仮想ディスク内の別 .BAS ファイルを読み込んだり、そのまま実行したり、現在のプログラムに結合（MERGE）したりします。',
    params: ['ファイル名 : 仮想ディスク内の .BAS ファイル名'],
    snippet: ['10 RUN "STAGE2.BAS"'],
    example: '10 PRINT "仮想ディスクに .BAS を入れると RUN や MERGE で呼び出せます"',
    tip: '複数ファイルで構成された MSX ゲームや ZIP/LZH アーカイブの連動実行に対応しています。',
  },
];

export const ALL_COMMANDS: CommandDoc[] = [...COMMANDS, ...EXTENDED_COMMANDS];

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function stripQuotedStrings(text: string): string {
  let out = '';
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuote = !inQuote;
      out += ' ';
    } else {
      out += inQuote ? ' ' : ch;
    }
  }
  return out;
}

interface StatementSpan {
  text: string;
  start: number;
  end: number;
}

function splitBasicStatements(line: string): StatementSpan[] {
  const spans: StatementSpan[] = [];
  let start = 0;
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (!inQuote) {
      if (ch === "'") {
        // Rest of line is a comment statement
        if (i > start) {
          spans.push({ text: line.slice(start, i), start, end: i });
        }
        spans.push({ text: line.slice(i), start: i, end: line.length });
        return spans;
      }
      if (ch === ':') {
        spans.push({ text: line.slice(start, i), start, end: i });
        start = i + 1;
      }
    }
  }
  spans.push({ text: line.slice(start), start, end: line.length });
  return spans;
}

export interface BasicDocSegment {
  text: string;
  start: number;
  end: number;
  doc: CommandDoc | null;
}

interface KeywordEntry {
  key: string;
  doc: CommandDoc;
  isMultiWord: boolean;
  endsWithDollar: boolean;
}

const KEYWORD_ENTRIES: KeywordEntry[] = (() => {
  const map = new Map<string, CommandDoc>();
  const register = (key: string, doc: CommandDoc): void => {
    const upper = key.toUpperCase().trim();
    if (!upper || upper === "'" || upper === '?') return;
    if (!/^[A-Z][A-Z0-9$ ]*$/.test(upper)) return;
    if (!map.has(upper)) {
      map.set(upper, doc);
    }
  };

  for (const cmd of ALL_COMMANDS) {
    register(cmd.id, cmd);
    register(cmd.keyword, cmd);
    if (cmd.aliases) {
      for (const a of cmd.aliases) {
        register(a, cmd);
      }
    }
  }

  // Extra aliases & multi-word commands
  const defUsrDoc = ALL_COMMANDS.find((c) => c.id === 'DEFUSR');
  if (defUsrDoc) register('DEF USR', defUsrDoc);
  const inputDoc = ALL_COMMANDS.find((c) => c.id === 'INPUT');
  if (inputDoc) register('LINE INPUT', inputDoc);
  const printDoc = ALL_COMMANDS.find((c) => c.id === 'PRINT');
  if (printDoc) {
    register('TAB', printDoc);
    register('SPC', printDoc);
  }
  const locateDoc = ALL_COMMANDS.find((c) => c.id === 'LOCATE');
  if (locateDoc) {
    register('CSRLIN', locateDoc);
    register('POS', locateDoc);
  }
  const stickDoc = ALL_COMMANDS.find((c) => c.id === 'STICK');
  if (stickDoc) {
    register('PAD', stickDoc);
    register('PDL', stickDoc);
  }

  return Array.from(map.entries())
    .map(([key, doc]) => ({
      key,
      doc,
      isMultiWord: key.includes(' '),
      endsWithDollar: key.endsWith('$'),
    }))
    .sort((a, b) => b.key.length - a.key.length);
})();

const COMPACT_LETTER_PREFIX_KEYWORDS = new Set<string>([
  'FOR',
  'NEXT',
  'IF',
  'THEN',
  'ELSE',
  'GOTO',
  'GOSUB',
  'PRINT',
  'LET',
  'DIM',
  'READ',
  'DRAW',
  'PLAY',
  'DEFINT',
  'DEFSNG',
  'DEFDBL',
  'DEFSTR',
]);

/**
 * Tokenize a single MSX BASIC line into plain text and clickable command/function segments.
 * Handles string literals, REM / ' comments, ? shorthand, multi-word commands, and space-omitted
 * MSX BASIC forms (e.g., 10SCREEN2:COLOR15,0,0:CLS, GOTO100, FORI=1TO10).
 */
export function tokenizeBasicLineForDocs(line: string): BasicDocSegment[] {
  if (!line) return [];

  const segments: BasicDocSegment[] = [];
  const pushSeg = (start: number, end: number, doc: CommandDoc | null): void => {
    if (end <= start) return;
    const text = line.slice(start, end);
    const prev = segments[segments.length - 1];
    if (doc === null && prev && prev.doc === null && prev.end === start) {
      prev.text += text;
      prev.end = end;
      return;
    }
    segments.push({ text, start, end, doc });
  };

  const upper = line.toUpperCase();
  const remDoc = ALL_COMMANDS.find((c) => c.id === 'REM') ?? null;
  const printDoc = ALL_COMMANDS.find((c) => c.id === 'PRINT') ?? null;
  const callDoc = ALL_COMMANDS.find((c) => c.id === 'CALL') ?? null;
  const callPauseDoc = ALL_COMMANDS.find((c) => c.id === 'CALL PAUSE') ?? null;
  const callMusicDoc = ALL_COMMANDS.find((c) => c.id === 'CALL MUSIC') ?? null;
  const defUsrDoc = ALL_COMMANDS.find((c) => c.id === 'DEFUSR') ?? null;
  const usrDoc = defUsrDoc;

  let i = 0;
  let atStatementStart = true;

  // Skip leading whitespace and line number (e.g., "10 " or "10" in "10SCREEN2")
  const leadMatch = line.match(/^\s*\d+\s*/);
  if (leadMatch && leadMatch[0].length > 0) {
    pushSeg(0, leadMatch[0].length, null);
    i = leadMatch[0].length;
  }

  while (i < line.length) {
    const ch = line[i];

    // Whitespace
    if (ch === ' ' || ch === '\t') {
      const start = i;
      while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
      pushSeg(start, i, null);
      continue;
    }

    // Statement separator
    if (ch === ':') {
      pushSeg(i, i + 1, null);
      i++;
      atStatementStart = true;
      continue;
    }

    // String literal
    if (ch === '"') {
      const start = i;
      i++;
      while (i < line.length && line[i] !== '"') i++;
      if (i < line.length && line[i] === '"') i++;
      pushSeg(start, i, null);
      atStatementStart = false;
      continue;
    }

    // Single-quote comment: clickable ' token, rest of line is comment text
    if (ch === "'") {
      pushSeg(i, i + 1, remDoc);
      if (i + 1 < line.length) {
        pushSeg(i + 1, line.length, null);
      }
      break;
    }

    // ? shorthand for PRINT
    if (ch === '?') {
      pushSeg(i, i + 1, printDoc);
      i++;
      atStatementStart = false;
      continue;
    }

    // _ shorthand for CALL (e.g. _TURBOON, _KANJI, _SYSTEM, _PAUSE, _MUSIC)
    if (ch === '_' && atStatementStart) {
      const start = i;
      i++;
      while (i < line.length && /[A-Za-z0-9]/.test(line[i])) i++;
      const tokenUpper = upper.slice(start + 1, i);
      const matchedCallDoc =
        /^PAUSE(?=$|[0-9])/.test(tokenUpper) && callPauseDoc
          ? callPauseDoc
          : /^MUSIC(?=$|[0-9])/.test(tokenUpper) && callMusicDoc
            ? callMusicDoc
            : callDoc;
      pushSeg(start, i, matchedCallDoc);
      atStatementStart = false;
      continue;
    }

    // Check keyword match when starting on an ASCII letter and not preceded by a letter/underscore
    const prevCh = i > 0 ? upper[i - 1] : '';
    const canStartKeyword = /[A-Z]/.test(upper[i]) && !/[A-Z_]/.test(prevCh);

    if (canStartKeyword) {
      // Special case: REM comment
      if (
        upper.startsWith('REM', i) &&
        (i + 3 >= upper.length || !/[A-Z0-9_$]/.test(upper[i + 3]))
      ) {
        pushSeg(i, i + 3, remDoc);
        if (i + 3 < line.length) {
          pushSeg(i + 3, line.length, null);
        }
        break;
      }

      // Special case: DEF USR0..9 / DEFUSR0..9 / USR0..9
      const defUsrMatch = upper.slice(i).match(/^DEF\s+USR\d?(?![A-Z0-9_$])/);
      if (defUsrMatch && defUsrDoc) {
        pushSeg(i, i + defUsrMatch[0].length, defUsrDoc);
        i += defUsrMatch[0].length;
        atStatementStart = false;
        continue;
      }
      const defUsrCompact = upper.slice(i).match(/^DEFUSR\d?(?![A-Z0-9_$])/);
      if (defUsrCompact && defUsrDoc) {
        pushSeg(i, i + defUsrCompact[0].length, defUsrDoc);
        i += defUsrCompact[0].length;
        atStatementStart = false;
        continue;
      }
      const usrMatch = upper.slice(i).match(/^USR\d(?![A-Z0-9_$])/);
      if (usrMatch && usrDoc) {
        pushSeg(i, i + usrMatch[0].length, usrDoc);
        i += usrMatch[0].length;
        atStatementStart = false;
        continue;
      }

      let matchedEntry: KeywordEntry | null = null;
      let matchedLen = 0;

      for (const entry of KEYWORD_ENTRIES) {
        if (entry.isMultiWord) {
          const parts = entry.key.split(' ');
          const re = new RegExp(`^${escapeRegExp(parts[0])}\\s+${escapeRegExp(parts[1])}(?![A-Z0-9_$])`);
          const m = upper.slice(i).match(re);
          if (m) {
            matchedEntry = entry;
            matchedLen = m[0].length;
            break;
          }
          continue;
        }

        if (!upper.startsWith(entry.key, i)) continue;
        const endIdx = i + entry.key.length;
        const nextCh = endIdx < upper.length ? upper[endIdx] : '';

        // 1. Standard word boundary (whitespace, punctuation, operator, EOL)
        if (!nextCh || !/[A-Z0-9_$]/.test(nextCh)) {
          matchedEntry = entry;
          matchedLen = entry.key.length;
          break;
        }

        // 2. Space-omitted command followed by digit (e.g. SCREEN2, COLOR15, GOTO100, THEN200)
        if (
          !entry.endsWithDollar &&
          /[0-9]/.test(nextCh) &&
          (atStatementStart ||
            entry.key === 'THEN' ||
            entry.key === 'ELSE' ||
            entry.key === 'GOTO' ||
            entry.key === 'GOSUB' ||
            entry.key === 'TO' ||
            entry.key === 'RESTORE')
        ) {
          matchedEntry = entry;
          matchedLen = entry.key.length;
          break;
        }

        // 3. Space-omitted statement keyword followed by variable/keyword letter
        //    (e.g. FORI=1TO10, NEXTI, IFA=1THEN200, DEFINTA-Z)
        if (
          !entry.endsWithDollar &&
          /[A-Z]/.test(nextCh) &&
          COMPACT_LETTER_PREFIX_KEYWORDS.has(entry.key) &&
          (atStatementStart || entry.key === 'THEN' || entry.key === 'ELSE')
        ) {
          // Ensure we don't split a longer valid identifier unless it looks like MSX compact syntax
          const rest = upper.slice(endIdx);
          const looksCompact =
            /^[A-Z]\s*=/.test(rest) || // FORI=1, IFA=1, LETA=1
            /^[A-Z](?:-[A-Z])?(?:\s*(?:,|:|$))/.test(rest) || // NEXTI, DEFINTA-Z
            /^(?:GOTO|GOSUB|PRINT|CLS|END|RETURN|STOP|BEEP)\b/.test(rest); // THENGOTO100
          if (looksCompact) {
            matchedEntry = entry;
            matchedLen = entry.key.length;
            break;
          }
        }
      }

      if (matchedEntry && matchedLen > 0) {
        pushSeg(i, i + matchedLen, matchedEntry.doc);
        i += matchedLen;
        atStatementStart =
          matchedEntry.key === 'THEN' || matchedEntry.key === 'ELSE';
        continue;
      }
    }

    // Consume one non-keyword character
    pushSeg(i, i + 1, null);
    i++;
    atStatementStart = false;
  }

  return segments;
}

function findCommandDocInStatement(statement: string): CommandDoc | null {
  const segments = tokenizeBasicLineForDocs(statement);
  const firstToken = segments.find((s) => s.doc !== null);
  if (firstToken?.doc) return firstToken.doc;

  const upper = statement.toUpperCase();
  const withoutLineNum = upper.replace(/^\s*\d+\s*/, '').trim();
  if (!withoutLineNum) return null;

  // Strip string literals before checking implicit LET assignment
  const codeOnly = stripQuotedStrings(withoutLineNum);

  // Assignment like A = 10 or X(I) = 10
  if (/^[A-Z][A-Z0-9$%#!]*\s*(?:\([^)]*\))?\s*=/.test(codeOnly)) {
    return ALL_COMMANDS.find((c) => c.id === 'LET') ?? null;
  }

  return null;
}

export function findCommandDocByKeyword(text: string, caretCol?: number): CommandDoc | null {
  if (!text || !text.trim()) return null;

  if (caretCol !== undefined) {
    const clamped = Math.max(0, Math.min(text.length, caretCol));

    // 1. Exact keyword/function directly under (or touching the edge of) the caret
    const segments = tokenizeBasicLineForDocs(text);
    const directSeg =
      segments.find((s) => s.doc !== null && clamped >= s.start && clamped <= s.end) ?? null;
    if (directSeg?.doc) return directSeg.doc;

    // 2. Active colon-separated statement containing the caret
    const spans = splitBasicStatements(text);
    const activeSpan =
      spans.find((s) => clamped >= s.start && clamped <= s.end) ?? spans[spans.length - 1];
    if (activeSpan) {
      const spanDoc = findCommandDocInStatement(activeSpan.text);
      if (spanDoc) return spanDoc;
    }
  }

  // 3. Fallback: inspect statements in order (first statement, then any remaining statement)
  const spans = splitBasicStatements(text);
  for (const span of spans) {
    const doc = findCommandDocInStatement(span.text);
    if (doc) return doc;
  }

  return null;
}


