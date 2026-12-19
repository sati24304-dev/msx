export type AsmDocCategory =
  | 'transfer'
  | 'alu'
  | 'control'
  | 'io_bios'
  | 'data'
  | 'directive';

export interface AsmInstructionDoc {
  id: string;
  mnemonic: string;
  aliases?: string[];
  category: AsmDocCategory;
  categoryLabel: string;
  shortDesc: string;
  syntax: string;
  description: string;
  operands: string[];
  flags: string;
  registers: string;
  snippet: string;
  example: string;
  tip: string;
}

export interface MsxBiosDoc {
  address: number;
  addrHex: string;
  name: string;
  categoryLabel: string;
  shortDesc: string;
  description: string;
  inputs: string[];
  outputs: string[];
  destroys: string;
  example: string;
  tip: string;
}

export interface AsmLineInspection {
  instruction: AsmInstructionDoc | null;
  bios: MsxBiosDoc | null;
  matchedMnemonic: string | null;
  matchedBiosSymbol: string | null;
}

export const ASM_INSTRUCTIONS: AsmInstructionDoc[] = [
  // === Transfer / Stack / Block ===
  {
    id: 'LD',
    mnemonic: 'LD',
    category: 'transfer',
    categoryLabel: 'データ転送',
    shortDesc: 'レジスタやメモリへ値を転送する',
    syntax: 'LD 転送先, 転送元',
    description:
      '最も頻繁に使う基本命令です。8ビット/16ビットの即値・レジスタ・メモリ間で値をコピーします（元の値は消えません）。',
    operands: [
      'LD A, 10 (即値をレジスタへ)',
      'LD B, A (レジスタ間コピー)',
      'LD A, (HL) (HL番地のメモリを読む)',
      'LD (HL), A (HL番地のメモリへ書く)',
      'LD HL, MSG (ラベルのアドレスを設定)',
    ],
    flags: '変化なし（LD A, I / LD A, R のみ影響）',
    registers: '指定した転送先レジスタのみ変更',
    snippet: '        LD A, 0',
    example: `        ORG &HC000
START:  LD HL, MSG
        LD A, (HL)      ; 先頭文字 'H' を読む
        CALL &H00A2     ; CHPUT で1文字表示
        RET
MSG:    DB "HELLO"`,
    tip: 'カッコ ( ) が付くと「そのアドレスの中身（メモリ）」を意味します。LD HL, (&HF7F8) はアドレス内の16ビット値を読み込みます。',
  },
  {
    id: 'PUSH',
    mnemonic: 'PUSH',
    category: 'transfer',
    categoryLabel: 'スタック操作',
    shortDesc: '16ビットレジスタをスタックに退避する',
    syntax: 'PUSH rr  (AF / BC / DE / HL / IX / IY)',
    description:
      'レジスタペアの内容をスタックに保存し、SP（スタックポインタ）を2減らします。サブルーチンやBIOS呼び出し前にレジスタを守るのに使います。',
    operands: ['AF / BC / DE / HL / IX / IY のいずれか'],
    flags: '変化なし',
    registers: 'SP = SP - 2',
    snippet: '        PUSH HL',
    example: `        PUSH HL         ; HLを退避
        LD A, '*'
        CALL &H00A2     ; CHPUT
        POP HL          ; HLを復元`,
    tip: 'PUSH した順番とは「逆の順番」で POP する必要があります（後入れ先出し：LIFO）。',
  },
  {
    id: 'POP',
    mnemonic: 'POP',
    category: 'transfer',
    categoryLabel: 'スタック操作',
    shortDesc: 'スタックから16ビットレジスタを復元する',
    syntax: 'POP rr  (AF / BC / DE / HL / IX / IY)',
    description:
      'スタックに退避していた2バイトを取り出してレジスタペアへ戻し、SPを2増やします。PUSH と必ずペアで使います。',
    operands: ['AF / BC / DE / HL / IX / IY のいずれか'],
    flags: 'POP AF のときのみ全フラグ復元',
    registers: '指定レジスタ更新、SP = SP + 2',
    snippet: '        POP HL',
    example: `        PUSH BC
        PUSH DE
        ; ... 処理 ...
        POP DE          ; 先にDEを戻す
        POP BC          ; 次にBCを戻す`,
    tip: 'PUSH と POP の回数がズレると、RET で戻る番地が壊れて暴走するので注意しましょう。',
  },
  {
    id: 'LDIR',
    mnemonic: 'LDIR',
    category: 'transfer',
    categoryLabel: 'ブロック転送',
    shortDesc: 'メモリをBCバイトぶん一括コピーする',
    syntax: 'LDIR',
    description:
      'HL番地からDE番地へ1バイトコピーし、HLとDEを+1、BCを-1する処理を BC=0 になるまで自動で繰り返します。',
    operands: ['HL: 転送元アドレス', 'DE: 転送先アドレス', 'BC: 転送バイト数'],
    flags: 'H=0, P/V=0, N=0（C, Z, S は変化なし）',
    registers: 'HL, DE は転送分だけ増加、BC = 0',
    snippet: '        LDIR',
    example: `        LD HL, SRC      ; コピー元
        LD DE, DST      ; コピー先
        LD BC, 16       ; 16バイト
        LDIR            ; 一括コピー！`,
    tip: 'VRAMへの転送には LDIR ではなく MSX BIOS の LDIRVM (005CH) を使います。',
  },
  {
    id: 'LDDR',
    mnemonic: 'LDDR',
    category: 'transfer',
    categoryLabel: 'ブロック転送',
    shortDesc: 'アドレスを減らしながら一括コピーする',
    syntax: 'LDDR',
    description:
      'HL番地からDE番地へコピーし、HLとDEを-1しながら BC=0 まで繰り返します。転送元と転送先が重なる後ろ方向コピーに便利です。',
    operands: ['HL: 転送元末尾アドレス', 'DE: 転送先末尾アドレス', 'BC: 転送バイト数'],
    flags: 'H=0, P/V=0, N=0',
    registers: 'HL, DE は減少、BC = 0',
    snippet: '        LDDR',
    example: `        LD HL, SRC+15
        LD DE, DST+15
        LD BC, 16
        LDDR`,
    tip: 'コピー先がコピー元より後ろに重なっているときは LDIR ではなく LDDR を使います。',
  },
  {
    id: 'LDI',
    mnemonic: 'LDI',
    aliases: ['LDD'],
    category: 'transfer',
    categoryLabel: 'ブロック転送',
    shortDesc: 'メモリを1バイト転送しポインタを更新する',
    syntax: 'LDI  /  LDD',
    description:
      '(HL) から (DE) へ1バイトだけコピーし、HL・DE を +1（LDDは-1）、BC を -1 します。高速な展開ループで重宝します。',
    operands: ['HL: 転送元', 'DE: 転送先', 'BC: カウンタ'],
    flags: 'BC=0 になると P/V=0（それ以外は1）',
    registers: 'HL, DE 更新、BC = BC - 1',
    snippet: '        LDI',
    example: `        LDI             ; 1バイト高速転送
        LDI             ; ループ展開で高速化`,
    tip: 'LDIR より LDI を複数並べる（ループ展開）と、Z80では転送速度が大幅に上がります。',
  },
  {
    id: 'EX',
    mnemonic: 'EX',
    aliases: ['EXX'],
    category: 'transfer',
    categoryLabel: 'レジスタ交換',
    shortDesc: 'レジスタ同士（または裏レジスタ）を交換する',
    syntax: 'EX DE, HL  /  EX AF, AF\'  /  EX (SP), HL  /  EXX',
    description:
      '2つのレジスタペアの内容を入れ替えます。EXX は BC/DE/HL を一気に裏レジスタ（BC\'/DE\'/HL\'）と切り替えます。',
    operands: ['EX DE, HL (最も多用)', 'EX AF, AF\' (裏AFと交換)', 'EXX (BC,DE,HLを一括交換)'],
    flags: 'EX AF, AF\' のみ全フラグ交換',
    registers: '指定レジスタペアを入れ替え',
    snippet: '        EX DE, HL',
    example: `        LD HL, &H1000
        LD DE, &H2000
        EX DE, HL       ; HL=&H2000, DE=&H1000`,
    tip: 'MSX BIOS 呼び出し中は裏レジスタを使うルーチンもあるため、EXX を使う際は割り込み(DI/EI)に注意しましょう。',
  },

  // === ALU / Math / Logic / Bit ===
  {
    id: 'ADD',
    mnemonic: 'ADD',
    aliases: ['ADC'],
    category: 'alu',
    categoryLabel: '算術演算',
    shortDesc: 'レジスタに値を加算する（ADCはキャリー付き）',
    syntax: 'ADD A, r/n/(HL)  /  ADD HL, rr',
    description:
      'Aレジスタ（8ビット）または HL/IX/IY（16ビット）に値を足します。ADD HL, HL は値を2倍にする定番テクニックです。',
    operands: ['ADD A, B / ADD A, 5', 'ADD HL, DE (16ビット加算)', 'ADC A, B (キャリーCも加算)'],
    flags: '8ビット: S, Z, H, P/V, N=0, C 更新 ／ 16ビット: H, N=0, C 更新',
    registers: 'A または HL/IX/IY が結果で上書き',
    snippet: '        ADD A, 1',
    example: `        LD HL, 21
        ADD HL, HL      ; HL = 42 (2倍)
        RET`,
    tip: '8ビット加算で255を超えるとキャリーフラグ (C) が1になります。多倍長加算には ADC を使います。',
  },
  {
    id: 'SUB',
    mnemonic: 'SUB',
    aliases: ['SBC'],
    category: 'alu',
    categoryLabel: '算術演算',
    shortDesc: 'Aレジスタから値を減算する（SBCはボロー付き）',
    syntax: 'SUB r/n/(HL)  /  SBC A, r  /  SBC HL, rr',
    description:
      'Aレジスタから指定した値を引きます。結果が0なら Zフラグが1、0未満（借り発生）なら Cフラグが1になります。',
    operands: ['SUB 10 (A = A - 10)', 'SUB B (A = A - B)', 'SBC HL, DE (16ビット減算)'],
    flags: 'S, Z, H, P/V, N=1, C すべて更新',
    registers: 'A（または HL）が結果で上書き',
    snippet: '        SUB 1',
    example: `        LD A, 10
        SUB 3           ; A = 7
        RET`,
    tip: '16ビットの減算には SUB HL は存在しないため、OR A でキャリーを0にしてから SBC HL, DE を使います。',
  },
  {
    id: 'CP',
    mnemonic: 'CP',
    category: 'alu',
    categoryLabel: '比較演算',
    shortDesc: 'Aレジスタと値を比較しフラグだけ更新する',
    syntax: 'CP r / n / (HL)',
    description:
      '内部的に A - 値 を計算してフラグだけを更新します（Aレジスタの値は変わりません）。直後に JR Z / JR NZ / JR C で条件分岐します。',
    operands: ['CP 0 (Aが0か調べる)', 'CP \'A\' (文字比較)', 'CP B (レジスタ比較)'],
    flags: 'A == 値 → Z=1 ／ A < 値 → C=1 ／ A >= 値 → C=0',
    registers: 'Aレジスタは変化なし（フラグのみ更新）',
    snippet: '        CP 0',
    example: `        CP 10           ; A と 10 を比較
        JR Z, EQUAL     ; 等しければ EQUAL へ
        JR C, LESS      ; A < 10 なら LESS へ`,
    tip: 'A が 0 かどうかを調べたいだけなら、CP 0（2バイト）より OR A（1バイト）の方が短くて高速です！',
  },
  {
    id: 'INC',
    mnemonic: 'INC',
    category: 'alu',
    categoryLabel: '増減演算',
    shortDesc: 'レジスタやメモリの値を +1 する',
    syntax: 'INC r / rr / (HL)',
    description:
      '指定したレジスタまたはメモリの内容を1増やします。ループカウンタの増加やポインタ（HLなど）を次の文字へ進めるのに使います。',
    operands: ['INC A / INC B (8ビット+1)', 'INC HL / INC DE (16ビット+1)', 'INC (HL) (メモリ+1)'],
    flags: '8ビット: S, Z, H, P/V, N=0（Cは変化なし！） ／ 16ビット: フラグ変化なし',
    registers: '対象レジスタ / メモリが +1',
    snippet: '        INC HL',
    example: `        LD HL, MSG
        LD A, (HL)      ; 1文字目
        INC HL          ; 次の文字アドレスへ
        LD A, (HL)      ; 2文字目`,
    tip: '16ビットの INC HL は Zフラグが変化しません。0チェックが必要な場合は LD A, H : OR L などを使います。',
  },
  {
    id: 'DEC',
    mnemonic: 'DEC',
    category: 'alu',
    categoryLabel: '増減演算',
    shortDesc: 'レジスタやメモリの値を -1 する',
    syntax: 'DEC r / rr / (HL)',
    description:
      '指定したレジスタまたはメモリの内容を1減らします。8ビットの DEC は結果が0になると Zフラグが1になるため、ループ終了判定に便利です。',
    operands: ['DEC B / DEC C (8ビット-1)', 'DEC HL / DEC BC (16ビット-1)', 'DEC (HL) (メモリ-1)'],
    flags: '8ビット: S, Z, H, P/V, N=1（Cは変化なし） ／ 16ビット: フラグ変化なし',
    registers: '対象レジスタ / メモリが -1',
    snippet: '        DEC B',
    example: `        LD C, 5
LOOP:   ; ... 処理 ...
        DEC C
        JR NZ, LOOP     ; Cが0になるまで繰り返す`,
    tip: 'Bレジスタをカウンタにできるなら、DEC B + JR NZ を1命令にした DJNZ を使うとさらにスッキリ書けます。',
  },
  {
    id: 'AND',
    mnemonic: 'AND',
    category: 'alu',
    categoryLabel: '論理演算',
    shortDesc: 'Aレジスタとビット論理積 (AND) を取る',
    syntax: 'AND r / n / (HL)',
    description:
      'Aレジスタと指定値の各ビットごとに AND を計算します。特定のビットだけを取り出す（ビットマスク）ときに使います。',
    operands: ['AND &H0F (下位4ビットだけ取り出す)', 'AND &H7F (最上位ビットを0にする)'],
    flags: 'S, Z, P/V 更新、H=1, N=0, C=0',
    registers: 'A = A & 値',
    snippet: '        AND &H0F',
    example: `        LD A, &H3A
        AND &H0F        ; A = &H0A (下位4bit)`,
    tip: 'C（キャリー）フラグを確実に 0 にクリアしたいときにも使えます。',
  },
  {
    id: 'OR',
    mnemonic: 'OR',
    category: 'alu',
    categoryLabel: '論理演算',
    shortDesc: 'Aレジスタとビット論理和 (OR) を取る',
    syntax: 'OR r / n / (HL)',
    description:
      'Aレジスタと指定値の各ビットごとに OR を計算します。OR A は A の値を変えずに Z=1（Aが0か）を調べられる定番イディオムです。',
    operands: ['OR A (A==0チェック & キャリークリア)', 'OR &H80 (最上位ビットを1にする)'],
    flags: 'S, Z, P/V 更新、H=0, N=0, C=0',
    registers: 'A = A | 値',
    snippet: '        OR A',
    example: `LOOP:   LD A, (HL)
        OR A            ; 終端の0かチェック
        RET Z           ; 0なら終了`,
    tip: 'Z80アセンブリでは「LD A, (HL) → OR A → JR Z, DONE」が文字列終端チェックの黄金パターンです。',
  },
  {
    id: 'XOR',
    mnemonic: 'XOR',
    category: 'alu',
    categoryLabel: '論理演算',
    shortDesc: 'Aレジスタと排他的論理和 (XOR) を取る',
    syntax: 'XOR r / n / (HL)',
    description:
      'Aレジスタと指定値の各ビットごとに XOR を計算します。XOR A は「Aを0にする」最も短く高速な命令（1バイト）として多用されます。',
    operands: ['XOR A (A = 0, Z=1, C=0)', 'XOR &HFF (全ビット反転)'],
    flags: 'S, Z, P/V 更新、H=0, N=0, C=0',
    registers: 'A = A ^ 値',
    snippet: '        XOR A',
    example: `        XOR A           ; LD A, 0 より高速＆1バイト節約！
        LD (SCORE), A`,
    tip: 'フラグを壊したくない場合は XOR A ではなく LD A, 0 を使いましょう。',
  },
  {
    id: 'BIT',
    mnemonic: 'BIT',
    aliases: ['SET', 'RES'],
    category: 'alu',
    categoryLabel: 'ビット操作',
    shortDesc: '指定ビットの検査 (BIT)・1にする (SET)・0にする (RES)',
    syntax: 'BIT b, r/(HL)  /  SET b, r  /  RES b, r',
    description:
      '第0〜第7ビットを直接操作します。BIT は指定ビットが 0 なら Z=1、1 なら Z=0 にします。キーマトリクス判定などに最適です。',
    operands: ['b: ビット番号 (0〜7)', 'r: A,B,C,D,E,H,L,(HL)'],
    flags: 'BIT: Z, H=1, N=0 更新 ／ SET, RES: 変化なし',
    registers: 'BITは変化なし ／ SET, RESは対象ビット変更',
    snippet: '        BIT 0, A',
    example: `        LD A, 8
        CALL &H0141     ; SNSMAT (カーソル/スペース行)
        BIT 0, A        ; スペースキー (bit 0) 判定
        JR Z, FIRE      ; 押されていれば0なのでZ=1`,
    tip: 'MSXのSNSMATでは「押されているキーのビットが0」になるため、BIT の後に JR Z で押下を判定します。',
  },
  {
    id: 'SLA',
    mnemonic: 'SLA',
    aliases: ['SRA', 'SRL', 'RL', 'RLA', 'RLC', 'RLCA', 'RR', 'RRA', 'RRC', 'RRCA'],
    category: 'alu',
    categoryLabel: 'シフト・ローテート',
    shortDesc: 'ビットを左右にシフトまたはローテートする',
    syntax: 'SLA r  /  SRL r  /  RLCA  /  RRCA  /  RLA  /  RRA',
    description:
      'ビット列を左右に1ビットずらします。左シフトで2倍、右シフト（SRL）で1/2（2で割る）を高速に計算できます。',
    operands: ['SLA/RLCA (左へ1ビット・2倍)', 'SRL/RRCA (右へ1ビット・半分)'],
    flags: '押し出されたビットがキャリー (C) に入る',
    registers: '対象レジスタのビットが1つ移動',
    snippet: '        SRL A',
    example: `        LD A, 16
        SRL A           ; A = 8 (1/2)
        SLA A           ; A = 16 (2倍)`,
    tip: 'Aレジスタだけなら RLCA / RRCA / RLA / RRA が1バイト・4ステートで最速です。',
  },
  {
    id: 'CPL',
    mnemonic: 'CPL',
    aliases: ['NEG', 'DAA', 'SCF', 'CCF'],
    category: 'alu',
    categoryLabel: '特殊演算',
    shortDesc: 'Aのビット反転 (CPL) / 符号反転 (NEG) / BCD補正 (DAA)',
    syntax: 'CPL  /  NEG  /  DAA  /  SCF  /  CCF',
    description:
      'CPLはAの全ビット反転、NEGは2の補数（-A）、DAAはBCD（10進スコア計算等）補正、SCFはC=1、CCFはC反転を行います。',
    operands: ['オペランドなし'],
    flags: '命令に応じて C / H / N / Z / S 更新',
    registers: 'CPL/NEG/DAA は A を変更',
    snippet: '        CPL',
    example: `        LD A, 5
        NEG             ; A = -5 (&HFB)`,
    tip: 'ゲームのスコアをBCD（16進表示そのまま10進に見える形式）で持つと、ADD + DAA だけで簡単に加算できます。',
  },

  // === Control Flow ===
  {
    id: 'JP',
    mnemonic: 'JP',
    category: 'control',
    categoryLabel: 'ジャンプ分岐',
    shortDesc: '指定アドレス（ラベル）へ絶対ジャンプする',
    syntax: 'JP ラベル  /  JP 条件, ラベル  /  JP (HL)',
    description:
      'プログラムの実行位置を指定ラベルへ移動します。条件（Z, NZ, C, NC, PO, PE, P, M）を付けると、条件成立時だけジャンプします。',
    operands: ['JP MAIN (無条件ジャンプ)', 'JP Z, LABEL (Z=1のときジャンプ)', 'JP NZ, LABEL (Z=0のとき)', 'JP (HL) (HLのアドレスへ)'],
    flags: '変化なし',
    registers: 'PC（プログラムカウンタ）を更新',
    snippet: '        JP START',
    example: `        CP 0
        JP Z, GAMEOVER  ; 0なら GAMEOVER へ
        JP MAINLOOP     ; メインループへ戻る`,
    tip: '移動距離が前後127バイト以内なら、JP（3バイト）より JR（2バイト）の方が省メモリです。',
  },
  {
    id: 'JR',
    mnemonic: 'JR',
    category: 'control',
    categoryLabel: '相対ジャンプ',
    shortDesc: '近くのラベルへ相対ジャンプする（±127バイト）',
    syntax: 'JR ラベル  /  JR 条件, ラベル  (Z / NZ / C / NC)',
    description:
      '現在位置からの相対距離でジャンプします。JP より1バイト短くリロケータブルですが、条件は Z / NZ / C / NC の4種類のみ使えます。',
    operands: ['JR LOOP (無条件)', 'JR Z, DONE (Z=1ならジャンプ)', 'JR NZ, LOOP (Z=0なら)', 'JR C, LESS (C=1なら)'],
    flags: '変化なし',
    registers: 'PC を相対更新',
    snippet: '        JR LOOP',
    example: `LOOP:   LD A, (HL)
        OR A
        JR Z, DONE      ; 0なら抜ける
        INC HL
        JR LOOP`,
    tip: '距離が遠すぎてアセンブルエラーが出た場合は JR を JP に書き換えましょう。',
  },
  {
    id: 'CALL',
    mnemonic: 'CALL',
    category: 'control',
    categoryLabel: 'サブルーチン呼出',
    shortDesc: 'サブルーチンや MSX BIOS を呼び出す',
    syntax: 'CALL ラベル/アドレス  /  CALL 条件, ラベル',
    description:
      '戻り先アドレスをスタックに積んでから指定先へジャンプします。呼び出し先が RET を実行すると、この次の行に戻ってきます。',
    operands: ['CALL SUB1 (自作サブルーチン)', 'CALL &H00A2 (MSX BIOS CHPUT)', 'CALL NZ, DRAW (条件付き呼出)'],
    flags: '変化なし（呼び出し先の処理による）',
    registers: 'SP = SP - 2, PC = 呼出先',
    snippet: '        CALL CHPUT',
    example: `        LD A, '!'
        CALL &H00A2     ; CHPUT を呼び出す
        RET`,
    tip: 'BASIC の GOSUB に相当します。MSX BIOS の機能を呼び出すときもすべて CALL を使います。',
  },
  {
    id: 'RET',
    mnemonic: 'RET',
    aliases: ['RETI', 'RETN'],
    category: 'control',
    categoryLabel: 'サブルーチン復帰',
    shortDesc: 'サブルーチン（またはBASIC）へ戻る',
    syntax: 'RET  /  RET 条件  (Z / NZ / C / NC / PO / PE / P / M)',
    description:
      'スタックから戻り先アドレスを取り出して復帰します。BASIC の USR() や BLOAD,R から呼ばれた場合、最後の RET で BASIC に戻ります。',
    operands: ['RET (無条件リターン)', 'RET Z (Z=1なら戻る)', 'RET NZ (Z=0なら戻る)'],
    flags: '変化なし',
    registers: 'SP = SP + 2, PC 復元',
    snippet: '        RET',
    example: `LOOP:   LD A, (HL)
        OR A
        RET Z           ; 0ならそのまま終了して戻る
        CALL CHPUT
        INC HL
        JR LOOP`,
    tip: 'サブルーチン末尾が CALL SUB : RET のときは、JP SUB にまとめるとスタックと速度を節約できます（末尾呼び出し最適化）。',
  },
  {
    id: 'DJNZ',
    mnemonic: 'DJNZ',
    category: 'control',
    categoryLabel: 'ループ制御',
    shortDesc: 'Bを-1し、0でなければラベルへジャンプする',
    syntax: 'DJNZ ラベル',
    description:
      'Z80自慢の専用ループ命令です。「DEC B」と「JR NZ, ラベル」を1命令で高速に実行します。最大256回ループ（B=0指定）できます。',
    operands: ['B: ループ回数（1〜255, 0なら256回）', 'ラベル: ループ先頭（±127バイト以内）'],
    flags: '変化なし（Zフラグも変わらない）',
    registers: 'B = B - 1',
    snippet: '        DJNZ LOOP',
    example: `        LD B, 10        ; 10回繰り返す
LOOP:   LD A, '*'
        CALL &H00A2     ; CHPUT
        DJNZ LOOP       ; Bを減らして0でなければ戻る`,
    tip: 'ループ内で B レジスタを壊す BIOS/サブルーチンを呼ぶ場合は、PUSH BC / POP BC で保護しましょう。',
  },
  {
    id: 'RST',
    mnemonic: 'RST',
    category: 'control',
    categoryLabel: 'リスタート呼出',
    shortDesc: '00H〜38Hの固定アドレスを1バイトでCALLする',
    syntax: 'RST &H00 / &H08 / &H10 / &H18 / &H20 / &H28 / &H30 / &H38',
    description:
      '通常の CALL（3バイト）の代わりに1バイトで固定ベクタを呼び出します。MSXでは RST 18H (CHPUT) や RST 20H (DCOMPR) がBIOSに割り当てられています。',
    operands: ['&H00, &H08, &H10, &H18, &H20, &H28, &H30, &H38'],
    flags: '呼び出し先に依存',
    registers: 'SP = SP - 2',
    snippet: '        RST &H18',
    example: `        LD A, 'A'
        RST &H18        ; MSXではCHPUT相当（1バイト！）`,
    tip: 'MSXのメインROMでは RST &H20 が「HLとDEの16ビット比較 (DCOMPR)」として定義されています。',
  },
  {
    id: 'NOP',
    mnemonic: 'NOP',
    category: 'control',
    categoryLabel: '制御',
    shortDesc: '何もしない（4ステート時間稼ぎ）',
    syntax: 'NOP',
    description:
      'CPUは何も行わず次の命令へ進みます。VDPアクセス間の微小なウェイト（待ち時間）や、デバッグ用のプレースホルダに使います。',
    operands: ['オペランドなし'],
    flags: '変化なし',
    registers: '変化なし',
    snippet: '        NOP',
    example: `        OUT (&H98), A
        NOP             ; VDPウェイト
        NOP`,
    tip: '実機のMSXではVDPへの連続書き込み時に少しウェイトが必要な場面があり、NOPがよく使われます。',
  },
  {
    id: 'HALT',
    mnemonic: 'HALT',
    category: 'control',
    categoryLabel: '制御・同期',
    shortDesc: '次の割り込み（V-SYNC等）までCPUを待機する',
    syntax: 'HALT',
    description:
      '割り込みが発生するまでCPUの実行を一時停止します。MSXでは1/60秒ごとのV-SYNC割り込み待ち（ゲーム速度の一定化）に使われます。',
    operands: ['オペランドなし'],
    flags: '変化なし',
    registers: '変化なし',
    snippet: '        HALT',
    example: `WAIT:   EI              ; 割り込み許可を確認
        HALT            ; 次の1/60秒フレームまで待機
        RET`,
    tip: 'DI（割り込み禁止）の状態で HALT を実行すると復帰できなくなるので、必ず EI の後で使いましょう。',
  },

  // === I/O & Interrupts ===
  {
    id: 'OUT',
    mnemonic: 'OUT',
    aliases: ['OUTI', 'OTIR', 'OUTD', 'OTDR'],
    category: 'io_bios',
    categoryLabel: 'ハードウェアI/O',
    shortDesc: 'I/Oポート（VDP/PSG等）へデータを出力する',
    syntax: 'OUT (n), A  /  OUT (C), r',
    description:
      '周辺チップのI/Oポートへ1バイト書き込みます。MSXでは &H98/&H99 がVDP（画面）、&HA0/&HA1 がPSG（サウンド）ポートです。',
    operands: ['&H98: VDP VRAMデータ', '&H99: VDP コマンド/レジスタ', '&HA0: PSGレジスタ選択', '&HA1: PSGデータ書込'],
    flags: 'OUT (n), A / OUT (C), r は変化なし',
    registers: '変化なし（OTIR等はHL, Bを更新）',
    snippet: '        OUT (&H98), A',
    example: `        LD A, 7         ; PSG レジスタ7 (ミキサー)
        OUT (&HA0), A
        LD A, &HBE      ; Ch.A トーンON
        OUT (&HA1), A`,
    tip: 'VDPポート(&H98/&H99)を直接触るときは、割り込みと競合しないよう DI 〜 EI で囲むのが鉄則です。',
  },
  {
    id: 'IN',
    mnemonic: 'IN',
    aliases: ['INI', 'INIR', 'IND', 'INDR'],
    category: 'io_bios',
    categoryLabel: 'ハードウェアI/O',
    shortDesc: 'I/Oポートからデータを読み込む',
    syntax: 'IN A, (n)  /  IN r, (C)',
    description:
      '周辺チップのI/Oポートから1バイト読み込みます。VDPのステータス読み出し(&H99)やPSGの入力(&HA2)、PPI(&HA8〜&HAA)などに使います。',
    operands: ['&H98: VDP VRAM読込', '&H99: VDP ステータス読込', '&HA2: PSGデータ読込'],
    flags: 'IN A, (n): 変化なし ／ IN r, (C): S, Z, H=0, P/V, N=0 更新',
    registers: 'A（または指定レジスタ）に読込値を格納',
    snippet: '        IN A, (&H98)',
    example: `        IN A, (&H99)    ; VDPステータスを読む`,
    tip: '初心者の方はポート直接操作よりも、まず WRTVRM / RDVRM / WRTPSG などの MSX BIOS を使うと安全です。',
  },
  {
    id: 'DI',
    mnemonic: 'DI',
    category: 'io_bios',
    categoryLabel: '割り込み制御',
    shortDesc: 'マスク可能割り込みを禁止する',
    syntax: 'DI',
    description:
      '1/60秒のタイマー割り込み（V-SYNC）を一時的に止めます。VDPのアドレス設定中など、途中で割り込まれると困る処理の前に置きます。',
    operands: ['オペランドなし'],
    flags: '変化なし',
    registers: 'IFF1 = 0, IFF2 = 0',
    snippet: '        DI',
    example: `        DI              ; 割り込み禁止
        ; ... VDP高速書き込み ...
        EI              ; 終わったら必ず許可！`,
    tip: 'DI のまま終了するとキーボードや時計が止まってしまうため、処理が終わったら必ず EI で戻しましょう。',
  },
  {
    id: 'EI',
    mnemonic: 'EI',
    aliases: ['IM'],
    category: 'io_bios',
    categoryLabel: '割り込み制御',
    shortDesc: '割り込みを許可する（IMはモード設定）',
    syntax: 'EI  /  IM 1',
    description:
      'DI で禁止した割り込みを再び許可します。MSX は通常割り込みモード 1 (IM 1) で動作しており、1/60秒ごとに 0038H が呼ばれます。',
    operands: ['オペランドなし（IM は 0 / 1 / 2）'],
    flags: '変化なし',
    registers: 'IFF1 = 1, IFF2 = 1',
    snippet: '        EI',
    example: `        EI              ; 割り込み許可
        HALT            ; V-SYNC待ち`,
    tip: 'EI の直後の1命令が実行されたあとに割り込みが有効になります。EI : HALT は定番の安全な組み合わせです。',
  },

  // === Directives & Data ===
  {
    id: 'ORG',
    mnemonic: 'ORG',
    category: 'directive',
    categoryLabel: '疑似命令',
    shortDesc: 'プログラムの配置開始アドレスを指定する',
    syntax: 'ORG アドレス  (例: ORG &HC000)',
    description:
      'アセンブラに対し、これ以降のコードやデータをメモリの何番地から配置するか指示します。CPUの命令ではなくアセンブラ用の設定です。',
    operands: ['&HC000 (MSX RAM上の定番配置アドレス)', '&HD000 / &H8000 など空きRAM領域'],
    flags: 'CPU命令ではないため影響なし',
    registers: '影響なし',
    snippet: '        ORG &HC000',
    example: `        ORG &HC000      ; C000H番地から配置
START:  LD A, 'A'
        CALL &H00A2
        RET`,
    tip: 'MSX BASIC と共存する場合、&HC000〜&HDFFF あたりが安全に使える定番のフリーRAM領域です。',
  },
  {
    id: 'EQU',
    mnemonic: 'EQU',
    category: 'directive',
    categoryLabel: '疑似命令',
    shortDesc: 'ラベルに定数・アドレスの名前を付ける',
    syntax: '名前 EQU 値  (例: CHPUT EQU &H00A2)',
    description:
      '数値やBIOSアドレスに分かりやすい名前（定数）を定義します。メモリを1バイトも消費せず、コードの読みやすさを大幅に向上させます。',
    operands: ['名前: 定数名（先頭から記述）', '値: アドレスや定数式'],
    flags: 'CPU命令ではないため影響なし',
    registers: '影響なし',
    snippet: 'CHPUT   EQU &H00A2',
    example: `CHPUT   EQU &H00A2
CHGMOD  EQU &H005F
        LD A, 1
        CALL CHGMOD     ; 数値よりずっと分かりやすい！`,
    tip: 'BIOSアドレスを EQU で定義しておくと、このエディタでも自動的にBIOS解説や色分けが連動します！',
  },
  {
    id: 'DEFB',
    mnemonic: 'DEFB',
    aliases: ['DB', 'DM', 'DEFM'],
    category: 'data',
    categoryLabel: 'データ定義',
    shortDesc: '1バイト数値や文字列データをメモリに配置する',
    syntax: 'DB 値1, 値2, "文字列", 0',
    description:
      '指定した8ビット数値やASCII文字列をそのままバイナリデータとして配置します。メッセージ、スプライトパターン、マップデータに使います。',
    operands: ['数値 (0〜255, &HFF)', '"文字列" (ASCIIコード列)', 'カンマ区切りで複数指定可'],
    flags: 'データ定義のため実行しないこと',
    registers: '影響なし',
    snippet: 'MSG:    DB "HELLO!", 0',
    example: `MSG:    DB "HELLO MSX!", 13, 10, 0
SPRITE: DB &B00111100, &B01111110, &B11111111`,
    tip: '文字列の最後に 0（終端文字）を置いておくと、OR A : JR Z で簡単に終わりを判定できます。',
  },
  {
    id: 'DEFW',
    mnemonic: 'DEFW',
    aliases: ['DW'],
    category: 'data',
    categoryLabel: 'データ定義',
    shortDesc: '16ビット数値（ワード/アドレス）を配置する',
    syntax: 'DW 16ビット値1, ラベル名, ...',
    description:
      '2バイト（16ビット）の数値やラベルアドレスをリトルエンディアン（下位バイト→上位バイトの順）でメモリに配置します。',
    operands: ['16ビット数値 (0〜65535)', 'ラベル名（ジャンプテーブル等）'],
    flags: 'データ定義のため実行しないこと',
    registers: '影響なし',
    snippet: 'ADDR:   DW &HC000',
    example: `TBL:    DW MSG1, MSG2   ; アドレステーブル
SCORE:  DW 0            ; 16ビット変数 (2バイト)`,
    tip: 'Z80はリトルエンディアンなので、DW &H1234 はメモリ上に 34H, 12H の順で並びます。',
  },
  {
    id: 'DEFS',
    mnemonic: 'DEFS',
    aliases: ['DS'],
    category: 'data',
    categoryLabel: 'データ定義',
    shortDesc: '指定バイト数の空き領域（ワークエリア）を確保する',
    syntax: 'DS バイト数  /  DS バイト数, 埋める値',
    description:
      '指定したサイズぶんのメモリ領域（既定は0埋め）を確保します。配列やバッファ、ワーク変数の領域確保に使います。',
    operands: ['バイト数: 確保するサイズ', '埋める値 (省略時は0)'],
    flags: 'データ定義のため実行しないこと',
    registers: '影響なし',
    snippet: 'BUF:    DS 32',
    example: `WORK:   DS 16           ; 16バイトのワーク領域を0で確保
FILL:   DS 8, &HFF      ; 8バイトを &HFF で埋める`,
    tip: 'データ定義（DB/DW/DS）は必ず RET や JP の後ろに置き、CPUがデータ部分を命令として誤実行しないようにしましょう。',
  },
  {
    id: 'END',
    mnemonic: 'END',
    category: 'directive',
    categoryLabel: '疑似命令',
    shortDesc: 'アセンブルの終了位置（または実行開始アドレス）を示す',
    syntax: 'END  /  END 開始ラベル',
    description:
      'ソースコードのアセンブル終端を示します。END START のようにラベルを添えると、BLOAD ,R 時の実行開始アドレスを指定できます。',
    operands: ['省略可（ラベル指定で実行開始アドレス設定）'],
    flags: 'CPU命令ではないため影響なし',
    registers: '影響なし',
    snippet: '        END START',
    example: `        ORG &HC000
START:  RET
        END START`,
    tip: '省略してもアセンブルできますが、コード先頭以外にエントリポイントがある場合は END START が便利です。',
  },
];

export const MSX_BIOS_DOCS: MsxBiosDoc[] = [
  {
    address: 0x0047,
    addrHex: '0047H',
    name: 'WRTVDP',
    categoryLabel: 'MSX BIOS (VDP)',
    shortDesc: 'VDPレジスタにデータを書き込む',
    description:
      'VDP（画面チップ）の指定レジスタへ値を設定します。画面色やスプライトサイズ、表示設定を変更するときに使います。',
    inputs: ['B: 書き込むデータ', 'C: VDPレジスタ番号 (0〜7)'],
    outputs: ['なし'],
    destroys: 'AF, BC',
    example: `        LD B, &HF4      ; 前景白・背景青
        LD C, 7         ; VDPレジスタ7
        CALL &H0047     ; WRTVDP`,
    tip: 'レジスタ値をワークエリア（RG0SAV〜）にも自動反映してくれるため、OUT (&H99) より安全です。',
  },
  {
    address: 0x004a,
    addrHex: '004AH',
    name: 'RDVRM',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'VRAMの指定アドレスから1バイト読み込む',
    description:
      'HLレジスタで指定した VRAM アドレスの内容を1バイト読み込み、Aレジスタに返します。画面上の文字やBGタイル確認に使います。',
    inputs: ['HL: 読み込む VRAM アドレス (&H0000〜&H3FFF)'],
    outputs: ['A: 読み込んだ1バイトデータ'],
    destroys: 'AF',
    example: `        LD HL, &H1800   ; SCREEN 1 パターンネーム先頭
        CALL &H004A     ; RDVRM (画面左上の文字を取得)`,
    tip: '複数バイト連続で読むときは、1バイトずつの RDVRM より LDIRMV (0059H) の方が高速です。',
  },
  {
    address: 0x004d,
    addrHex: '004DH',
    name: 'WRTVRM',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'VRAMの指定アドレスへ1バイト書き込む',
    description:
      'Aレジスタの値を、HLレジスタで指定した VRAM アドレスへ1バイト書き込みます。画面の任意座標に直接文字やキャラを置けます。',
    inputs: ['HL: 書き込む VRAM アドレス', 'A: 書き込むデータ'],
    outputs: ['なし'],
    destroys: 'AF',
    example: `        LD HL, &H1800   ; SCREEN 1 左上
        LD A, '*'       ; アスタリスク
        CALL &H004D     ; WRTVRM`,
    tip: 'SCREEN 1 の文字画面（パターンネームテーブル）は &H1800 から 32×24 = 768 バイト並んでいます。',
  },
  {
    address: 0x0050,
    addrHex: '0050H',
    name: 'SETRD',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'VRAM読み込み開始アドレスをVDPに設定する',
    description:
      'HLのVRAMアドレスをVDPへ読み込みモードでセットします。直後から IN A, (&H98) で連続読み込みできます。',
    inputs: ['HL: VRAM アドレス'],
    outputs: ['なし'],
    destroys: 'AF',
    example: `        LD HL, &H1800
        CALL &H0050     ; SETRD
        IN A, (&H98)    ; 1バイト目`,
    tip: 'VDPポートを直接連続読みする高速ルーチンの先頭で使います。',
  },
  {
    address: 0x0053,
    addrHex: '0053H',
    name: 'SETWRT',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'VRAM書き込み開始アドレスをVDPに設定する',
    description:
      'HLのVRAMアドレスをVDPへ書き込みモードでセットします。直後から OUT (&H98), A で高速に連続書き込みできます。',
    inputs: ['HL: VRAM アドレス'],
    outputs: ['なし'],
    destroys: 'AF',
    example: `        LD HL, &H1800
        CALL &H0053     ; SETWRT
        LD A, '#'
        OUT (&H98), A`,
    tip: 'WRTVRM をループで呼ぶより、SETWRT + OUT (&H98), A の方がずっと高速に描画できます。',
  },
  {
    address: 0x0056,
    addrHex: '0056H',
    name: 'FILVRM',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'VRAMの指定範囲を同じ値で一括塗りつぶす',
    description:
      'HL番地から BCバイトぶんの VRAM を、Aレジスタの値で一気に埋めます。画面クリアや背景の初期化、色テーブル設定に大活躍します。',
    inputs: ['HL: 開始 VRAM アドレス', 'BC: 書き込むバイト数', 'A: 埋める値'],
    outputs: ['なし'],
    destroys: 'AF, BC',
    example: `        LD HL, &H1800   ; 画面先頭
        LD BC, 768      ; 32x24文字
        LD A, ' '       ; スペースで埋める
        CALL &H0056     ; FILVRM`,
    tip: 'SCREEN 1 のカラーテーブル (&H2000, 32バイト) を FILVRM で塗ると一気に配色を変えられます。',
  },
  {
    address: 0x0059,
    addrHex: '0059H',
    name: 'LDIRMV',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'VRAM から RAM へブロック転送する',
    description:
      'HL番地の VRAM から DE番地のメイン RAM へ、BCバイトぶん一括コピーします。画面データの退避などに使います。',
    inputs: ['HL: 転送元 VRAM アドレス', 'DE: 転送先 RAM アドレス', 'BC: 転送バイト数'],
    outputs: ['なし'],
    destroys: 'ALL (AF, BC, DE, HL)',
    example: `        LD HL, &H1800   ; VRAM
        LD DE, BUF      ; RAMバッファ
        LD BC, 32       ; 1行ぶん
        CALL &H0059     ; LDIRMV`,
    tip: '名前は「LDIR Memory ← Vram (MV)」と覚えると LDIRVM と混同しにくくなります！',
  },
  {
    address: 0x005c,
    addrHex: '005CH',
    name: 'LDIRVM',
    categoryLabel: 'MSX BIOS (VRAM)',
    shortDesc: 'RAM から VRAM へブロック転送する',
    description:
      'HL番地のメイン RAM から DE番地の VRAM へ、BCバイトぶん一括転送します。スプライトパターンやマップ描画の超定番BIOSです。',
    inputs: ['HL: 転送元 RAM アドレス', 'DE: 転送先 VRAM アドレス', 'BC: 転送バイト数'],
    outputs: ['なし'],
    destroys: 'ALL (AF, BC, DE, HL)',
    example: `        LD HL, SPRDATA  ; RAM上のパターン
        LD DE, &H3800   ; スプライトパターンVRAM
        LD BC, 8        ; 8バイト
        CALL &H005C     ; LDIRVM`,
    tip: '名前は「LDIR Vram ← Memory (VM)」！スプライト定義や文字列の高速表示に必須のBIOSです。',
  },
  {
    address: 0x005f,
    addrHex: '005FH',
    name: 'CHGMOD',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: 'SCREEN モードを切り替える',
    description:
      'Aレジスタで指定した画面モード（0: TEXT40, 1: TEXT32, 2: GRAPHIC2, 3: MULTICOLOR 等）に切り替えます。BASICの SCREEN 命令に相当します。',
    inputs: ['A: スクリーンモード番号 (0〜3 / MSX2は〜8)'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        LD A, 1         ; SCREEN 1
        CALL &H005F     ; CHGMOD`,
    tip: 'CHGMOD を呼ぶとVRAMが初期化されるため、パターンの転送 (LDIRVM) は CHGMOD の後に行います。',
  },
  {
    address: 0x0062,
    addrHex: '0062H',
    name: 'CHGCLR',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: '画面の前景色・背景色・枠色を変更する',
    description:
      'ワークエリア FORCLR(&HF3E9), BAKCLR(&HF3EA), BDRCLR(&HF3EB) に設定した色をVDPへ反映します。BASIC の COLOR 命令に相当します。',
    inputs: ['ワークエリア FORCLR / BAKCLR / BDRCLR に色コード(0〜15)を設定'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        LD A, 15        ; 白
        LD (&HF3E9), A  ; FORCLR
        LD A, 1         ; 黒
        LD (&HF3EA), A  ; BAKCLR
        CALL &H0062     ; CHGCLR`,
    tip: '色コードは右上パネルの「色コード」タブで確認できます。',
  },
  {
    address: 0x006c,
    addrHex: '006CH',
    name: 'INITXT',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: 'SCREEN 0 (40×24テキスト画面) に初期化する',
    description: '画面をテキストモード (SCREEN 0) へ初期化します。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H006C     ; INITXT`,
    tip: '通常は A=0 で CHGMOD (005FH) を呼んでも同じ結果になります。',
  },
  {
    address: 0x006f,
    addrHex: '006FH',
    name: 'INIT32',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: 'SCREEN 1 (32×24テキスト画面) に初期化する',
    description: '画面を32桁テキスト＋スプライト対応モード (SCREEN 1) へ初期化します。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H006F     ; INIT32`,
    tip: 'ゲーム制作で一番よく使われる SCREEN 1 の初期化ルーチンです。',
  },
  {
    address: 0x0072,
    addrHex: '0072H',
    name: 'INIGRP',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: 'SCREEN 2 (256×192グラフィック画面) に初期化する',
    description: '高解像度グラフィックモード (SCREEN 2) へ初期化します。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H0072     ; INIGRP`,
    tip: 'SCREEN 2 では 8×1 ドット単位で2色指定できるため、繊細なBGや絵を描けます。',
  },
  {
    address: 0x008d,
    addrHex: '008DH',
    name: 'GRPPRT',
    categoryLabel: 'MSX BIOS (描画)',
    shortDesc: 'グラフィック画面に1文字描画する',
    description: 'SCREEN 2 などのグラフィック画面上の現在座標に、Aレジスタの文字を描画します。',
    inputs: ['A: 文字コード'],
    outputs: ['なし'],
    destroys: 'なし',
    example: `        LD A, 'G'
        CALL &H008D     ; GRPPRT`,
    tip: 'テキスト画面 (SCREEN 0/1) では CHPUT (00A2H) を使います。',
  },
  {
    address: 0x0090,
    addrHex: '0090H',
    name: 'GICINI',
    categoryLabel: 'MSX BIOS (PSG音)',
    shortDesc: 'PSG音源を初期化する（発音停止）',
    description:
      'PSG（AY-3-8910互換チップ）の全レジスタを初期状態にリセットし、鳴っている音をすべて止めます。サウンド処理の開始・終了時に呼びます。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H0090     ; GICINI (PSG初期化)`,
    tip: 'PSGで効果音を鳴らしたあとに音を止め忘れると鳴りっぱなしになるため、終了時に GICINI を呼ぶと安心です。',
  },
  {
    address: 0x0093,
    addrHex: '0093H',
    name: 'WRTPSG',
    categoryLabel: 'MSX BIOS (PSG音)',
    shortDesc: 'PSGレジスタへデータを書き込む',
    description:
      'Aレジスタで指定したPSGレジスタ番号(0〜13)に、Eレジスタの値を書き込みます。BASIC の SOUND 命令と同じ働きです。',
    inputs: ['A: PSGレジスタ番号 (0〜13)', 'E: 書き込む値 (0〜255)'],
    outputs: ['なし'],
    destroys: 'なし',
    example: `        LD A, 8         ; Ch.A 音量レジスタ
        LD E, 12        ; 音量12
        CALL &H0093     ; WRTPSG`,
    tip: 'レジスタ0,1でCh.Aの音程、レジスタ7でミキサー、レジスタ8で音量を制御できます。',
  },
  {
    address: 0x0096,
    addrHex: '0096H',
    name: 'RDPSG',
    categoryLabel: 'MSX BIOS (PSG音)',
    shortDesc: 'PSGレジスタの値を読み込む',
    description: 'Aレジスタで指定したPSGレジスタの現在値を読み込み、Aレジスタに返します。',
    inputs: ['A: PSGレジスタ番号 (0〜15)'],
    outputs: ['A: 読み込んだ値'],
    destroys: 'AF',
    example: `        LD A, 7
        CALL &H0096     ; RDPSG`,
    tip: 'ジョイスティックポートもPSGレジスタ14/15経由で読めますが、通常は GTSTCK / GTTRIG を使います。',
  },
  {
    address: 0x0099,
    addrHex: '0099H',
    name: 'STRTMS',
    categoryLabel: 'MSX BIOS (PSG音)',
    shortDesc: 'バックグラウンド音楽 (PLAY) の状態確認・再生開始',
    description:
      '音楽キューに溜まったバックグラウンド演奏（BASICのPLAY文相当）を開始・継続チェックします。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H0099     ; STRTMS`,
    tip: 'PSGのBGM演奏キューが待機中なら再生を開始し、再生中ならそのまま戻ります。',
  },
  {
    address: 0x009c,
    addrHex: '009CH',
    name: 'CHSNS',
    categoryLabel: 'MSX BIOS (キー入力)',
    shortDesc: 'キーバッファに入力があるか調べる',
    description:
      'キーボードバッファに未読の文字があるか確認します。キー待ちで止まらずに処理を進めたいときに使います。',
    inputs: ['なし'],
    outputs: ['Z=1: バッファ空 ／ Z=0: キー入力あり'],
    destroys: 'AF',
    example: `        CALL &H009C     ; CHSNS
        JR Z, NOKEY     ; 入力がなければスキップ
        CALL &H009F     ; CHGET で1文字取得`,
    tip: 'CHGET を直接呼ぶとキーが押されるまで止まるため、ノンブロッキング入力には CHSNS と組み合わせます。',
  },
  {
    address: 0x009f,
    addrHex: '009FH',
    name: 'CHGET',
    categoryLabel: 'MSX BIOS (キー入力)',
    shortDesc: 'キーボードから1文字入力されるまで待つ',
    description:
      'キーが押されるまで待機し、入力された文字コードを Aレジスタに返します。BASIC の INPUT$(1) に相当します。',
    inputs: ['なし'],
    outputs: ['A: 入力された文字コード'],
    destroys: 'AF',
    example: `        CALL &H009F     ; CHGET (キー待ち)
        CALL &H00A2     ; CHPUT (押された文字を表示)`,
    tip: 'アクションゲームのリアルタイム移動には CHGET ではなく SNSMAT (0141H) や GTSTCK (00D5H) を使います。',
  },
  {
    address: 0x00a2,
    addrHex: '00A2H',
    name: 'CHPUT',
    categoryLabel: 'MSX BIOS (文字表示)',
    shortDesc: '画面に1文字出力する',
    description:
      'Aレジスタに入っているASCII文字コードを現在のカーソル位置へ表示します。13 (CR)・10 (LF) で改行、12 で画面クリアもできます。',
    inputs: ['A: 表示する文字コード (例: \'A\', 13, 10)'],
    outputs: ['なし'],
    destroys: 'なし（レジスタは保存されます！）',
    example: `        LD A, 'M'
        CALL &H00A2     ; CHPUT
        LD A, 'S'
        CALL &H00A2
        LD A, 'X'
        CALL &H00A2`,
    tip: 'CHPUT はすべてのレジスタを破壊しない非常に親切なBIOSです。文字列表示ループにそのまま使えます！',
  },
  {
    address: 0x00b7,
    addrHex: '00B7H',
    name: 'BREAKX',
    categoryLabel: 'MSX BIOS (制御)',
    shortDesc: 'CTRL+STOP (中断キー) が押されているか調べる',
    description:
      'ユーザーが CTRL+STOP（この環境では Pause/Break または Ctrl+Esc）を押したかチェックします。無限ループの安全な脱出に使います。',
    inputs: ['なし'],
    outputs: ['C=1: CTRL+STOP 押下中 ／ C=0: 押されていない'],
    destroys: 'AF',
    example: `LOOP:   CALL &H00B7     ; BREAKX
        RET C           ; 中断キーが押されたら終了
        JR LOOP`,
    tip: '割り込み禁止 (DI) 中でも動作するため、長いマシン語ループの安全弁として入れておくと便利です。',
  },
  {
    address: 0x00c0,
    addrHex: '00C0H',
    name: 'BEEP',
    categoryLabel: 'MSX BIOS (音)',
    shortDesc: 'ビープ音を鳴らす',
    description: 'MSX標準のビープ音（BASIC の BEEP 命令と同じ）を鳴らします。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H00C0     ; BEEP`,
    tip: 'デバッグ時に「ここまで処理が到達したか」を音で確認するのにも役立ちます。',
  },
  {
    address: 0x00c3,
    addrHex: '00C3H',
    name: 'CLS',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: '画面をクリアしてカーソルを左上へ戻す',
    description: '現在の画面を消去します。呼び出す前に Zフラグを 1（例: XOR A）にしておくのが MSX BIOS の仕様です。',
    inputs: ['Z=1（XOR A を直前に実行するのが定番）'],
    outputs: ['なし'],
    destroys: 'AF, BC, DE',
    example: `        XOR A           ; Z=1 にする
        CALL &H00C3     ; CLS`,
    tip: 'Z=0 のまま CLS を呼ぶとクリアされずに戻ってしまうため、必ず XOR A : CALL &H00C3 とセットで書きます。',
  },
  {
    address: 0x00c6,
    addrHex: '00C6H',
    name: 'POSIT',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: 'テキストカーソル位置を移動する (LOCATE)',
    description: 'HレジスタをX座標(1〜)、LレジスタをY座標(1〜)としてカーソル位置を移動します。',
    inputs: ['H: X座標 (1〜32/40)', 'L: Y座標 (1〜24)'],
    outputs: ['なし'],
    destroys: 'AF',
    example: `        LD H, 10        ; X=10
        LD L, 5         ; Y=5
        CALL &H00C6     ; POSIT`,
    tip: 'BASICの LOCATE は 0始まりですが、BIOS の POSIT は 1始まり (左上が H=1, L=1) なので注意！',
  },
  {
    address: 0x00d2,
    addrHex: '00D2H',
    name: 'TOTEXT',
    categoryLabel: 'MSX BIOS (画面)',
    shortDesc: 'グラフィックモードからテキストモードへ戻す',
    description:
      '現在グラフィック画面（SCREEN 2 等）のとき、テキスト画面（SCREEN 0/1）へ戻します。マシン語終了時にBASIC画面へ復帰するのに使います。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        CALL &H00D2     ; TOTEXT (テキスト画面へ復帰)
        RET`,
    tip: 'ゲーム終了後に BASIC のプロンプトを正しく表示したいときに便利です。',
  },
  {
    address: 0x00d5,
    addrHex: '00D5H',
    name: 'GTSTCK',
    categoryLabel: 'MSX BIOS (入力)',
    shortDesc: 'カーソルキー / ジョイスティックの方向を取得する',
    description:
      'Aレジスタで指定した入力デバイス（0:カーソルキー, 1:ジョイスティック1, 2:ジョイスティック2）の8方向（0〜8）を取得します。',
    inputs: ['A: 0=キーボード, 1=Joy1, 2=Joy2'],
    outputs: ['A: 方向 (0=中央, 1=上, 2=右上, 3=右, 4=右下, 5=下, 6=左下, 7=左, 8=左上)'],
    destroys: 'ALL',
    example: `        XOR A           ; 0 = カーソルキー
        CALL &H00D5     ; GTSTCK
        CP 3            ; 右か？`,
    tip: 'BASIC の STICK(n) と同じ値を返します。USBゲームパッドもそのまま読み取れます！',
  },
  {
    address: 0x00d8,
    addrHex: '00D8H',
    name: 'GTTRIG',
    categoryLabel: 'MSX BIOS (入力)',
    shortDesc: 'スペースキー / トリガーボタンの状態を取得する',
    description:
      'Aレジスタで指定したトリガー（0:スペースキー, 1:Joy1-A, 2:Joy2-A, 3:Joy1-B, 4:Joy2-B）が押されているか調べます。',
    inputs: ['A: 0=Space, 1=Joy1-A, 2=Joy2-A, 3=Joy1-B, 4=Joy2-B'],
    outputs: ['A: &HFF (押下中) ／ 0 (離している)'],
    destroys: 'AF',
    example: `        XOR A           ; 0 = スペースキー
        CALL &H00D8     ; GTTRIG
        OR A
        JR NZ, SHOT     ; 押されていれば発射！`,
    tip: 'BASIC の STRIG(n) と同じ仕様で、押されていれば A = &HFF (-1) が返ります。',
  },
  {
    address: 0x0141,
    addrHex: '0141H',
    name: 'SNSMAT',
    categoryLabel: 'MSX BIOS (キー入力)',
    shortDesc: 'キーボードマトリクスの指定行を直接読み取る',
    description:
      'Aレジスタで指定した行（0〜10）の8キー同時押し状態を1バイトで取得します。押されているキーのビットが 0、離れていると 1 です。',
    inputs: ['A: マトリクス行番号 (例: 8 = 右/下/上/左/DEL/INS/HOME/SPACE)'],
    outputs: ['A: 各ビットがキー状態（0=押下, 1=未押下）'],
    destroys: 'AF, C',
    example: `        LD A, 8         ; 8行目 (カーソル＆スペース)
        CALL &H0141     ; SNSMAT
        BIT 0, A        ; SPACEキー
        JR Z, PRESSED`,
    tip: '複数キーの同時押し（斜め移動＋ショット等）を高速に判定できるため、アクションゲームに最適です！',
  },
  {
    address: 0x0156,
    addrHex: '0156H',
    name: 'KILBUF',
    categoryLabel: 'MSX BIOS (キー入力)',
    shortDesc: 'キーボードバッファを空にする',
    description:
      '溜まっているキー入力履歴をすべて消去します。ゲーム中に押したキーが終了後の BASIC 入力欄に溢れるのを防ぎます。',
    inputs: ['なし'],
    outputs: ['なし'],
    destroys: 'HL',
    example: `        CALL &H0156     ; KILBUF (キーバッファ消去)
        RET`,
    tip: 'SNSMAT や GTSTCK でゲームを作ったあと、RET する直前に KILBUF を呼ぶのが MSX プログラマの定番マナーです。',
  },
  {
    address: 0x001c,
    addrHex: '001CH',
    name: 'CALSLT',
    categoryLabel: 'MSX BIOS (スロット)',
    shortDesc: '別スロットのルーチンを呼び出す（インタースロットコール）',
    description:
      'IY上位バイトで指定したスロットの IX番地を呼び出します。MSX2のSUB-ROM呼び出しなどに使われます。',
    inputs: ['IY上位(IYH): スロット番号', 'IX: 呼び出しアドレス'],
    outputs: ['呼び出し先に依存'],
    destroys: '呼び出し先に依存',
    example: `        LD IX, &H00D5
        LD IY, (&HFCC0) ; メインROMスロット
        CALL &H001C     ; CALSLT`,
    tip: '通常のメインROM BIOS (0000H〜015FH) はそのまま CALL できます。',
  },
  {
    address: 0x0024,
    addrHex: '0024H',
    name: 'ENASLT',
    categoryLabel: 'MSX BIOS (スロット)',
    shortDesc: '指定ページのメモリ空間にスロットを切り替える',
    description:
      'Hレジスタ上位2ビットで指定したページ (0〜3) に、Aレジスタのスロットを割り当てます。',
    inputs: ['A: スロット番号', 'H: 対象ページの上位アドレス (&H00/&H40/&H80/&HC0)'],
    outputs: ['なし'],
    destroys: 'ALL',
    example: `        LD A, (&HFCC1)  ; EXPTBL (メインROM)
        LD H, &H40      ; ページ1
        CALL &H0024     ; ENASLT`,
    tip: 'ページ3 (&HC000〜) を切り替えると実行中のRAM自身が消えるので注意しましょう。',
  },
];

const INSTRUCTION_MAP = new Map<string, AsmInstructionDoc>();
for (const doc of ASM_INSTRUCTIONS) {
  INSTRUCTION_MAP.set(doc.mnemonic.toUpperCase(), doc);
  if (doc.aliases) {
    for (const a of doc.aliases) {
      INSTRUCTION_MAP.set(a.toUpperCase(), doc);
    }
  }
}

const BIOS_BY_ADDR = new Map<number, MsxBiosDoc>();
const BIOS_BY_NAME = new Map<string, MsxBiosDoc>();
for (const b of MSX_BIOS_DOCS) {
  BIOS_BY_ADDR.set(b.address, b);
  BIOS_BY_NAME.set(b.name.toUpperCase(), b);
}

export function findAsmInstructionDoc(mnemonic: string): AsmInstructionDoc | null {
  return INSTRUCTION_MAP.get(mnemonic.toUpperCase()) ?? null;
}

export function findMsxBiosByAddress(addr: number): MsxBiosDoc | null {
  return BIOS_BY_ADDR.get(addr & 0xffff) ?? null;
}

export function findMsxBiosByName(name: string): MsxBiosDoc | null {
  return BIOS_BY_NAME.get(name.toUpperCase()) ?? null;
}

/**
 * Parse common Z80 numeric literal formats: &H00A2, 00A2H, $00A2, 0x00A2, #00A2, decimal.
 */
export function parseAsmNumberLiteral(raw: string): number | null {
  const s = raw.trim().toUpperCase();
  if (!s) return null;
  if (/^&H[0-9A-F]+$/.test(s)) return parseInt(s.slice(2), 16);
  if (/^&B[01_]+$/.test(s)) return parseInt(s.slice(2).replace(/_/g, ''), 2);
  if (/^&O[0-7]+$/.test(s)) return parseInt(s.slice(2), 8);
  if (/^&[0-9A-F]+$/.test(s)) return parseInt(s.slice(1), 16);
  if (/^0X[0-9A-F]+$/.test(s)) return parseInt(s.slice(2), 16);
  if (/^[$#][0-9A-F]+$/.test(s)) return parseInt(s.slice(1), 16);
  if (/^[0-9][0-9A-F]*H$/.test(s)) return parseInt(s.slice(0, -1), 16);
  if (/^[01]+B$/.test(s)) return parseInt(s.slice(0, -1), 2);
  if (/^[0-7]+[OQ]$/.test(s)) return parseInt(s.slice(0, -1), 8);
  if (/^[0-9]+D$/.test(s)) return parseInt(s.slice(0, -1), 10);
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (/^[0-9][0-9A-F]*$/.test(s)) return parseInt(s, 16);
  return null;
}

/**
 * Strip ; comment while respecting quoted strings.
 */
export function stripAsmComment(line: string): string {
  let inQuote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === ';') {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Inspect a single ASM source line to find its Z80 instruction/directive and any MSX BIOS call.
 */
export function inspectAsmLine(
  rawLine: string,
  equMap?: Map<string, number>
): AsmLineInspection {
  const code = stripAsmComment(rawLine).trim();
  if (!code) {
    return { instruction: null, bios: null, matchedMnemonic: null, matchedBiosSymbol: null };
  }

  // Handle "NAME EQU VALUE" (no colon)
  const equMatch = code.match(/^([A-Za-z_.@?][A-Za-z0-9_.@?$]*)\s+EQU\s+(.+)$/i);
  if (equMatch) {
    const symName = equMatch[1].toUpperCase();
    const valStr = equMatch[2].trim();
    const num = parseAsmNumberLiteral(valStr);
    const bios =
      (num !== null ? findMsxBiosByAddress(num) : null) ?? findMsxBiosByName(symName);
    return {
      instruction: findAsmInstructionDoc('EQU'),
      bios,
      matchedMnemonic: 'EQU',
      matchedBiosSymbol: bios ? symName : null,
    };
  }

  // Strip optional leading label with colon "LABEL: ..."
  let rest = code;
  const labelColon = rest.match(/^([A-Za-z_.@?][A-Za-z0-9_.@?$]*):\s*(.*)$/);
  if (labelColon) {
    rest = labelColon[2].trim();
  }

  if (!rest) {
    return { instruction: null, bios: null, matchedMnemonic: null, matchedBiosSymbol: null };
  }

  // Extract first token as mnemonic; if unknown and there's a second token that IS a known mnemonic/directive,
  // treat the first token as a colon-less label (e.g. "MSG DB 'HI'").
  const tokens = rest.split(/\s+/);
  let mnemonic = tokens[0].toUpperCase();
  let operandText = rest.slice(tokens[0].length).trim();

  let instruction = findAsmInstructionDoc(mnemonic);
  if (!instruction && tokens.length >= 2) {
    const second = tokens[1].toUpperCase();
    const secondDoc = findAsmInstructionDoc(second);
    if (secondDoc) {
      mnemonic = second;
      instruction = secondDoc;
      const idx = rest.indexOf(tokens[1], tokens[0].length);
      operandText = idx >= 0 ? rest.slice(idx + tokens[1].length).trim() : '';
    }
  }

  // Check if operand references a known MSX BIOS address or symbol
  let bios: MsxBiosDoc | null = null;
  let matchedBiosSymbol: string | null = null;

  if (operandText) {
    // For conditional CALL/JP like "CALL NZ, CHPUT", check last comma-separated operand too
    const parts = operandText.split(',').map((p) => p.trim());
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i];
      const num = parseAsmNumberLiteral(part);
      if (num !== null) {
        const byAddr = findMsxBiosByAddress(num);
        if (byAddr) {
          bios = byAddr;
          matchedBiosSymbol = part;
          break;
        }
      }
      const upperPart = part.toUpperCase();
      if (equMap && equMap.has(upperPart)) {
        const resolved = equMap.get(upperPart)!;
        const byAddr = findMsxBiosByAddress(resolved);
        if (byAddr) {
          bios = byAddr;
          matchedBiosSymbol = upperPart;
          break;
        }
      }
      const byName = findMsxBiosByName(upperPart);
      if (byName) {
        bios = byName;
        matchedBiosSymbol = upperPart;
        break;
      }
    }
  }

  return {
    instruction,
    bios,
    matchedMnemonic: instruction ? mnemonic : null,
    matchedBiosSymbol,
  };
}
