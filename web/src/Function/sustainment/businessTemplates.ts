import {
  emptyDefinition, type ApprovalDef, type DefinitionSection, type FieldDef, type FunctionDefinition, type MatchDef, type NormDef,
  type ScreenDef, type ScreenFilter, type TypeDef, type ViewDef,
} from './definition';

// =============================================================
// Business templates (業務の型, PRODUCT.md §9.4): the starting definitions
// Clayware hands out. A company picks one when it creates a Sustainment, or
// picks a single function when it adds one, and then changes what differs
// for it. Picking copies the text into the Space, in the person's language;
// the copy is the company's own from then on.
//
// A template is a working application as it stands: the records with their
// fields, who confirms them, and the screens people use. Records that refer
// to one another are in one function, since a reference points at a record
// of its own function.
//
// Written in English and Japanese; the other languages get the English.
// =============================================================

type Text = { en: string; ja: string };
type Lines = Partial<Record<DefinitionSection, Text[]>>;

type FieldTemplate = Omit<FieldDef, 'label' | 'options'> & { label: Text; options?: Text[] };
type TypeTemplate = Omit<TypeDef, 'label' | 'fields'> & { label: Text; fields: FieldTemplate[] };
type FilterTemplate = { field: string; is: Text[] };
type ScreenTemplate = Omit<ScreenDef, 'label' | 'filter' | 'metrics' | 'labels'> & {
  label: Text; filter?: FilterTemplate[]; metrics?: { key: string; label: Text; sum?: string; filter?: FilterTemplate[] }[]; labels?: Record<string, Text>;
};

export interface FunctionTemplate {
  key: string;
  icon: string;
  name: Text;
  intent: Text;
  sections: Lines;
  types: TypeTemplate[];
  screens: ScreenTemplate[];
  approvals?: (Omit<ApprovalDef, 'label' | 'steps'> & { label: Text; steps: (Omit<ApprovalDef['steps'][number], 'label'> & { label: Text })[] })[];
  norms?: (Omit<NormDef, 'label'> & { label: Text })[];
  matches?: (Omit<MatchDef, 'label'> & { label: Text })[];
  views?: (Omit<ViewDef, 'label'> & { label: Text })[];
}

export interface BusinessTemplate {
  key: string;
  icon: string;
  name: Text;
  /** What it is for, the Sustainment's description when picked. */
  purpose: Text;
  functions: FunctionTemplate[];
}

const T = (en: string, ja: string): Text => ({ en, ja });
/** A field: its key, its type, its name, and what else its type takes. */
const F = (key: string, type: string, en: string, ja: string, more: Partial<Omit<FieldTemplate, 'key' | 'type' | 'label'>> = {}): FieldTemplate => ({ key, type, label: T(en, ja), ...more });
const notes = (): FieldTemplate => F('notes', 'text', 'Notes', 'メモ', { format: 'multiline' });

const STAGE = { lead: T('Lead', '見込み'), proposal: T('Proposal', '提案'), negotiation: T('Negotiation', '交渉'), won: T('Won', '受注'), lost: T('Lost', '失注') };
const OPEN_STAGES = [STAGE.lead, STAGE.proposal, STAGE.negotiation];
const ASK = { open: T('Open', '未対応'), doing: T('In progress', '対応中'), waiting: T('Waiting for the customer', '回答待ち'), closed: T('Closed', '完了') };
const PRIORITY = { urgent: T('Urgent', '緊急'), normal: T('Normal', '通常'), low: T('Low', '低') };

const CRM: BusinessTemplate = {
  key: 'crm', icon: 'lucide:handshake',
  name: T('CRM', '顧客管理'),
  purpose: T('Keep customers, deals and inquiries in one place, so nobody loses track of who needs what.',
    '顧客・商談・問い合わせを一か所に保ち、誰に何が必要かを見失わないようにする。'),
  functions: [
    {
      key: 'crm.accounts', icon: 'lucide:building-2',
      name: T('Customers and deals', '顧客と商談'),
      intent: T('Sales and support keep one record per customer company, its contacts, every deal and every inquiry, and see what to do next.',
        '営業とサポートが、取引先ごとに担当者・商談・問い合わせを一つの記録に持ち、次にすることが分かる。'),
      sections: {
        norms: [T('One account per company; merging two is a proposal until someone confirms it', '会社ごとに取引先は一つ。二つをまとめるのは、人が確かめるまで提案のまま')],
        time: [T('A deal with no next step for 14 days is flagged', '次の一手が 14 日ない商談は知らせる'),
          T('Reply to inquiries within 1 business day; urgent within 2 hours', '問い合わせは 1 営業日以内に回答。緊急は 2 時間以内')],
        intake: [T('Business cards, email signatures, contact form, support email', '名刺・メールの署名・問い合わせフォーム・サポート用メール')],
      },
      types: [
        { key: 'deal', kind: 'commitment', label: T('Deal', '商談'), title: 'name', fields: [
          F('name', 'text', 'Deal name', '商談名'), F('account', 'ref', 'Account', '取引先', { ref: 'account' }),
          F('stage', 'choice', 'Stage', '段階', { options: Object.values(STAGE) }), F('amount', 'money', 'Expected amount', '見込み金額'),
          F('close_on', 'date', 'Expected close', '受注予定日'), F('owner', 'text', 'Owner', '担当'),
          F('next_step', 'text', 'Next step', '次の一手'), F('next_on', 'date', 'Next step by', '次の一手の期日'), notes()] },
        { key: 'account', kind: 'party', label: T('Account', '取引先'), title: 'name', fields: [
          F('name', 'text', 'Company name', '社名'), F('industry', 'text', 'Industry', '業種'), F('owner', 'text', 'Owner', '担当'),
          F('phone', 'text', 'Phone', '電話', { format: 'phone' }), F('website', 'text', 'Website', 'ウェブサイト', { format: 'url' }),
          F('address', 'text', 'Address', '所在地'), notes()] },
        { key: 'contact', kind: 'party', label: T('Contact', '担当者'), title: 'name', fields: [
          F('name', 'text', 'Name', '氏名'), F('account', 'ref', 'Account', '取引先', { ref: 'account' }), F('role', 'text', 'Role', '役職'),
          F('email', 'text', 'Email', 'メール', { format: 'email' }), F('phone', 'text', 'Phone', '電話', { format: 'phone' }), notes()] },
        { key: 'inquiry', kind: 'commitment', label: T('Inquiry', '問い合わせ'), title: 'subject', fields: [
          F('subject', 'text', 'Subject', '件名'), F('account', 'ref', 'Account', '取引先', { ref: 'account' }), F('contact', 'ref', 'Contact', '担当者', { ref: 'contact' }),
          F('status', 'choice', 'Status', '状態', { options: Object.values(ASK) }), F('priority', 'choice', 'Priority', '優先度', { options: Object.values(PRIORITY) }),
          F('received_on', 'date', 'Received', '受付日'), F('due_on', 'date', 'Reply by', '回答期限'), F('owner', 'text', 'Owner', '担当'),
          F('question', 'text', 'Question', '内容', { format: 'multiline' }), F('answer', 'text', 'Answer', '回答', { format: 'multiline' })] },
        { key: 'activity', kind: 'fact', label: T('Contact made', '接触の記録'), title: 'summary', fields: [
          F('summary', 'text', 'Summary', '要点'), F('on', 'date', 'Date', '日付'),
          F('channel', 'choice', 'Channel', '手段', { options: [T('Meeting', '訪問・面談'), T('Call', '電話'), T('Email', 'メール'), T('Online', 'オンライン')] }),
          F('account', 'ref', 'Account', '取引先', { ref: 'account' }), F('deal', 'ref', 'Deal', '商談', { ref: 'deal' }), F('who', 'text', 'By', '記録した人'), notes()] },
      ],
      screens: [
        { key: 'deals', type: 'deal', label: T('Deals', '商談'), icon: 'lucide:briefcase', layout: 'board', group: 'stage', date: 'close_on', columns: ['account', 'stage', 'amount', 'close_on', 'owner', 'next_step', 'next_on'],
          metrics: [
            { key: 'open_count', label: T('Open deals', '進行中の商談'), filter: [{ field: 'stage', is: OPEN_STAGES }] },
            { key: 'open_amount', label: T('Open pipeline', '進行中の見込み金額'), sum: 'amount', filter: [{ field: 'stage', is: OPEN_STAGES }] },
            { key: 'won_amount', label: T('Won', '受注した金額'), sum: 'amount', filter: [{ field: 'stage', is: [STAGE.won] }] }] },
        { key: 'accounts', type: 'account', label: T('Accounts', '取引先'), icon: 'lucide:building-2', columns: ['industry', 'owner', 'phone', 'website', 'address'], order: [{ column: 'name' }] },
        { key: 'contacts', type: 'contact', label: T('Contacts', '担当者'), columns: ['account', 'role', 'email', 'phone'], order: [{ column: 'name' }] },
        { key: 'inquiries', type: 'inquiry', label: T('Inquiries', '問い合わせ'), icon: 'lucide:message-square', group: 'status', date: 'due_on', columns: ['account', 'status', 'priority', 'due_on', 'owner', 'received_on'], order: [{ column: 'status' }, { column: 'due_on' }],
          metrics: [{ key: 'unanswered', label: T('Inquiries to answer', '未完了の問い合わせ'), filter: [{ field: 'status', is: [ASK.open, ASK.doing, ASK.waiting] }] }] },
        { key: 'activities', type: 'activity', label: T('Contacts made', '接触の記録'), icon: 'lucide:phone', date: 'on', columns: ['on', 'channel', 'account', 'deal', 'who'] },
      ],
    },
  ],
};

const BILL = { draft: T('To send', '発行前'), sent: T('Sent', '送付済み'), paid: T('Paid', '入金済み'), void: T('Void', '取り消し') };
const COST = [T('Travel', '旅費交通費'), T('Meals', '会議・飲食費'), T('Supplies', '消耗品費'), T('Communication', '通信費'), T('Other', 'その他')];

const ACCOUNTING: BusinessTemplate = {
  key: 'accounting', icon: 'lucide:receipt',
  name: T('Accounting', '経理'),
  purpose: T('Bill customers, pay expenses and match money in and out, so the books are right at month end.',
    '請求・経費・入金を正しく記録し、月末に帳簿が合っている状態を保つ。'),
  functions: [
    {
      key: 'accounting.invoicing', icon: 'lucide:file-text',
      name: T('Invoicing and payments', '請求と入金'),
      intent: T('Accounting sends every customer a correct invoice, matches each deposit to the invoices it pays and knows what is still unpaid.',
        '経理がすべての取引先へ正しい請求書を出し、入金を請求に消し込み、未入金を把握する。'),
      sections: {
        norms: [T('The total is the amount plus tax', '合計は税抜の金額と税の和')],
        time: [T('Close on the 20th, invoice by the 25th, due end of next month', '20 日締め、25 日までに発行、翌月末払い'),
          T('Overdue after the due date: reminder on day 3, call on day 10', '期日を過ぎたら 3 日目に催促メール、10 日目に電話')],
        intake: [T('Bank statement (CSV) every morning', '毎朝の銀行明細（CSV）')],
      },
      types: [
        { key: 'invoice', kind: 'commitment', label: T('Invoice', '請求書'), title: 'number', fields: [
          F('number', 'text', 'Invoice number', '請求番号'), F('customer', 'ref', 'Customer', '取引先', { ref: 'customer' }), F('subject', 'text', 'Subject', '件名'),
          F('status', 'choice', 'Status', '状態', { options: Object.values(BILL) }), F('issued_on', 'date', 'Issued', '発行日'), F('due_on', 'date', 'Due', '支払期日'),
          F('amount', 'money', 'Amount before tax', '税抜の金額'), F('tax', 'money', 'Tax', '税'), F('total', 'money', 'Total', '合計'), F('lines', 'text', 'Lines', '明細', { format: 'multiline' }), notes()] },
        { key: 'deposit', kind: 'fact', label: T('Deposit', '入金'), title: 'payer', fields: [
          F('payer', 'text', 'Payer name', '振込名義'), F('on', 'date', 'Date', '入金日'), F('amount', 'money', 'Amount', '金額'),
          F('customer', 'ref', 'Customer', '取引先', { ref: 'customer' }), notes()] },
        { key: 'application', kind: 'fact', label: T('Payment match', '消し込み'), title: 'memo', fields: [
          F('memo', 'text', 'What is matched', '内容'), F('invoice', 'ref', 'Invoice', '請求書', { ref: 'invoice' }), F('deposit', 'ref', 'Deposit', '入金', { ref: 'deposit' }),
          F('amount', 'money', 'Amount matched', '消し込む金額')] },
        { key: 'customer', kind: 'party', label: T('Customer', '取引先'), title: 'name', fields: [
          F('name', 'text', 'Customer name', '取引先名'), F('address', 'text', 'Billing address', '請求先の住所'), F('email', 'text', 'Email', 'メール', { format: 'email' }),
          F('terms', 'text', 'Payment terms', '支払条件'), F('payer_name', 'text', 'Payer name', '振込名義'), notes()] },
      ],
      norms: [{ key: 'invoice_total', label: T('Total with tax', '税込の合計'), on: 'invoice', derive: 'total', expr: 'amount + tax', version: 1 }],
      matches: [{ key: 'payment', label: T('Payments', '入金の消し込み'), type: 'application', amount: 'amount', commitment: { field: 'invoice', amount: 'total' }, fact: { field: 'deposit', amount: 'amount' } }],
      views: [{ key: 'receivables', label: T('Unpaid invoices', '未入金の請求'), type: 'invoice',
        columns: { number: 'number', customer: 'customer.name', due_on: 'due_on', total: 'total', left: 'total - sum(application.filter(a, a.invoice.number == number).map(a, a.amount))', overdue: 'as_of > due_on' },
        where: 'status != "VOID" && total - sum(application.filter(a, a.invoice.number == number).map(a, a.amount)) > 0', order: [{ column: 'due_on' }] }],
      screens: [
        { key: 'invoices', type: 'invoice', label: T('Invoices', '請求書'), icon: 'lucide:file-text', group: 'status', date: 'due_on', columns: ['customer', 'subject', 'status', 'issued_on', 'due_on', 'total'],
          metrics: [
            { key: 'to_send', label: T('To send', '発行前の請求'), filter: [{ field: 'status', is: [BILL.draft] }] },
            { key: 'awaiting', label: T('Sent and unpaid', '送付済み・未入金'), sum: 'total', filter: [{ field: 'status', is: [BILL.sent] }] },
            { key: 'paid', label: T('Paid', '入金済み'), sum: 'total', filter: [{ field: 'status', is: [BILL.paid] }] }] },
        { key: 'deposits', type: 'deposit', label: T('Deposits', '入金'), icon: 'lucide:wallet', date: 'on', columns: ['on', 'amount', 'customer'] },
        { key: 'applications', type: 'application', label: T('Payment matches', '消し込み'), icon: 'lucide:arrow-left-right', columns: ['invoice', 'deposit', 'amount'] },
        { key: 'customers', type: 'customer', label: T('Customers', '取引先'), columns: ['email', 'terms', 'payer_name', 'address'], order: [{ column: 'name' }] },
        { key: 'unpaid', view: 'receivables', label: T('Unpaid invoices', '未入金の請求'), columns: ['number', 'customer', 'due_on', 'overdue', 'total', 'left'], totals: ['total', 'left'], labels: {
          number: T('Invoice number', '請求番号'), customer: T('Customer', '取引先'), due_on: T('Due', '支払期日'), total: T('Total', '合計'), left: T('Left to pay', '残り'), overdue: T('Overdue', '期日超過') } },
      ],
    },
    {
      key: 'accounting.expenses', icon: 'lucide:wallet',
      name: T('Expenses', '経費精算'),
      intent: T('Members claim what they paid for the company; accounting checks the receipt and pays it back.',
        'メンバーが会社のために払ったものを申請し、経理が領収書を確かめて払い戻す。'),
      sections: {
        norms: [T('Each claim has its receipt', '申請ごとに領収書がある'), T('Claims older than 3 months are not accepted', '3 か月より前の立替は受け付けない')],
        time: [T('Claims close at month end; paid on the 10th', '月末締め、翌 10 日払い')],
        intake: [T('Receipt photos sent by chat or email', 'チャットやメールで送られた領収書の写真')],
      },
      types: [
        { key: 'claim', kind: 'document', label: T('Expense claim', '経費の申請'), title: 'purpose', fields: [
          F('purpose', 'text', 'What for', '用途'), F('member', 'text', 'Claimed by', '申請者'), F('paid_on', 'date', 'Paid on', '支払日'),
          F('category', 'choice', 'Category', '科目', { options: COST }), F('amount', 'money', 'Amount', '金額'), F('shop', 'text', 'Shop', '支払先'),
          F('payment', 'choice', 'Paid with', '支払方法', { options: [T('Own money', '立替'), T('Company card', '会社のカード')] }), notes()] },
        { key: 'reimbursement', kind: 'fact', label: T('Reimbursement', '払い戻し'), title: 'title', fields: [
          F('title', 'text', 'What was paid back', '内容'), F('claim', 'ref', 'Claim', '申請', { ref: 'claim' }), F('paid_on', 'date', 'Paid back on', '払い戻し日'), F('amount', 'money', 'Amount', '金額')] },
      ],
      approvals: [{ key: 'claim_check', label: T('Expense claims', '経費の申請'), type: 'claim', steps: [{ label: T('Accounting', '経理の確認'), role: 'owner' }] }],
      screens: [
        { key: 'claims', type: 'claim', label: T('Expense claims', '経費の申請'), icon: 'lucide:wallet', group: 'category', date: 'paid_on', columns: ['member', 'paid_on', 'category', 'amount', 'shop', 'payment'],
          metrics: [{ key: 'count', label: T('Claims', '申請の件数') }, { key: 'total', label: T('Claimed', '申請の合計'), sum: 'amount' }] },
        { key: 'reimbursements', type: 'reimbursement', label: T('Reimbursements', '払い戻し'), columns: ['claim', 'paid_on', 'amount'],
          metrics: [{ key: 'paid', label: T('Paid back', '払い戻した合計'), sum: 'amount' }] },
      ],
    },
  ],
};

const STEP = { todo: T('To do', '未着手'), doing: T('In progress', '進行中'), done: T('Done', '完了') };
const LEAVE = [T('Paid leave', '有給休暇'), T('Sick leave', '病気休暇'), T('Special leave', '特別休暇'), T('Unpaid', '欠勤')];

const HR: BusinessTemplate = {
  key: 'hr', icon: 'lucide:users',
  name: T('HR and payroll', '人事・労務'),
  purpose: T('Keep working hours and joining and leaving right, so pay and legal filings are correct.',
    '勤怠と入退社の手続きを正しく保ち、給与と届け出を間違えないようにする。'),
  functions: [
    {
      key: 'hr.attendance', icon: 'lucide:clock',
      name: T('Members and attendance', 'メンバーと勤怠'),
      intent: T('Members record their working hours and leave; managers check them before payroll closes, and HR gets joining and leaving done on time.',
        'メンバーが勤務と休暇を記録し、上長が給与の締め前に確かめ、人事が入退社の手続きを期限までに済ませる。'),
      sections: {
        norms: [T('Overtime limit: 45 hours a month', '残業の上限：月 45 時間')],
        time: [T('Close on the last day of the month', '月末締め')],
      },
      types: [
        { key: 'workday', kind: 'fact', label: T('Workday', '勤務'), title: 'title', fields: [
          F('title', 'text', 'What was worked on', '業務の内容'), F('member', 'ref', 'Member', 'メンバー', { ref: 'member' }), F('on', 'date', 'Date', '日付'),
          F('start_at', 'datetime', 'Start', '出勤'), F('end_at', 'datetime', 'End', '退勤'), F('hours', 'quantity', 'Hours worked', '労働時間', { unit: 'h' }), F('overtime', 'quantity', 'Overtime', '残業', { unit: 'h' }), notes()] },
        { key: 'leave', kind: 'commitment', label: T('Leave request', '休暇の申請'), title: 'reason', fields: [
          F('reason', 'text', 'Reason', '理由'), F('member', 'ref', 'Member', 'メンバー', { ref: 'member' }), F('kind', 'choice', 'Kind', '種類', { options: LEAVE }),
          F('from_on', 'date', 'From', '開始日'), F('to_on', 'date', 'To', '終了日'), F('days', 'quantity', 'Days', '日数', { unit: 'day' })] },
        { key: 'procedure', kind: 'commitment', label: T('Procedure', '入退社の手続き'), title: 'name', fields: [
          F('name', 'text', 'Step', '手続き'), F('member', 'ref', 'Member', 'メンバー', { ref: 'member' }), F('kind', 'choice', 'For', '区分', { options: [T('Joining', '入社'), T('Leaving', '退社')] }),
          F('status', 'choice', 'Status', '状態', { options: Object.values(STEP) }), F('due_on', 'date', 'Due', '期限'), F('owner', 'text', 'Owner', '担当'), notes()] },
        { key: 'member', kind: 'party', label: T('Member', 'メンバー'), title: 'name', fields: [
          F('name', 'text', 'Name', '氏名'), F('unit', 'text', 'Unit', '所属'), F('role', 'text', 'Role', '役職'),
          F('contract', 'choice', 'Contract', '雇用形態', { options: [T('Full time', '正社員'), T('Fixed term', '契約社員'), T('Part time', 'パート・アルバイト')] }),
          F('joined_on', 'date', 'Joined', '入社日'), F('left_on', 'date', 'Left', '退社日'), F('email', 'text', 'Email', 'メール', { format: 'email' }), notes()] },
      ],
      approvals: [{ key: 'leave_check', label: T('Leave requests', '休暇の申請'), type: 'leave', steps: [{ label: T('Manager', '上長の承認'), role: 'owner' }] }],
      screens: [
        { key: 'workdays', type: 'workday', label: T('Attendance', '勤怠'), icon: 'lucide:clock', date: 'on', columns: ['member', 'on', 'start_at', 'end_at', 'hours', 'overtime'],
          metrics: [{ key: 'hours', label: T('Hours worked', '労働時間の合計'), sum: 'hours' }, { key: 'overtime', label: T('Overtime', '残業の合計'), sum: 'overtime' }] },
        { key: 'leaves', type: 'leave', label: T('Leave', '休暇'), icon: 'lucide:calendar-days', layout: 'calendar', date: 'from_on', group: 'kind', columns: ['member', 'kind', 'from_on', 'to_on', 'days'] },
        { key: 'procedures', type: 'procedure', label: T('Joining and leaving', '入社・退社の手続き'), icon: 'lucide:user-plus', layout: 'board', group: 'status', date: 'due_on', columns: ['member', 'kind', 'status', 'due_on', 'owner'],
          metrics: [{ key: 'open', label: T('Steps left', '残っている手続き'), filter: [{ field: 'status', is: [STEP.todo, STEP.doing] }] }] },
        { key: 'members', type: 'member', label: T('Members', 'メンバー'), columns: ['unit', 'role', 'contract', 'joined_on', 'email'], order: [{ column: 'name' }] },
      ],
    },
  ],
};

const ORDER = { draft: T('To order', '発注前'), ordered: T('Ordered', '発注済み'), part: T('Part received', '一部入荷'), received: T('Received', '入荷済み'), cancelled: T('Cancelled', '取り消し') };

const INVENTORY: BusinessTemplate = {
  key: 'inventory', icon: 'lucide:package',
  name: T('Purchasing and stock', '購買・在庫'),
  purpose: T('Order what is needed in time and know how much stock there really is.',
    '必要なものを間に合うように発注し、在庫が実際にいくつあるかを把握する。'),
  functions: [
    {
      key: 'inventory.orders', icon: 'lucide:shopping-cart',
      name: T('Orders and stock', '発注と在庫'),
      intent: T('Purchasing orders from suppliers and checks what arrives; the warehouse knows the stock of every item and corrects it with a count.',
        '購買が仕入先へ発注して入荷を確かめ、倉庫がすべての品目の在庫を把握し、棚卸で正す。'),
      sections: {
        norms: [T('Reorder when stock falls below the safety level', '安全在庫を下回ったら発注する')],
        time: [T('Count on the last business day of the month', '月末の最終営業日に棚卸')],
        intake: [T('Supplier invoices and delivery notes by email', 'メールで届く仕入先の請求書と納品書')],
      },
      types: [
        { key: 'order', kind: 'commitment', label: T('Purchase order', '発注'), title: 'number', fields: [
          F('number', 'text', 'Order number', '発注番号'), F('supplier', 'ref', 'Supplier', '仕入先', { ref: 'supplier' }), F('item', 'ref', 'Item', '品目', { ref: 'item' }),
          F('quantity', 'number', 'Quantity', '数量'), F('price', 'money', 'Unit price', '単価'), F('total', 'money', 'Total', '合計'),
          F('status', 'choice', 'Status', '状態', { options: Object.values(ORDER) }), F('ordered_on', 'date', 'Ordered', '発注日'), F('due_on', 'date', 'Delivery date', '納期'), notes()] },
        { key: 'receipt', kind: 'fact', label: T('Goods received', '入荷'), title: 'note_number', fields: [
          F('note_number', 'text', 'Delivery note', '納品書番号'), F('order', 'ref', 'Purchase order', '発注', { ref: 'order' }), F('item', 'ref', 'Item', '品目', { ref: 'item' }),
          F('quantity', 'number', 'Quantity', '数量'), F('on', 'date', 'Received on', '入荷日'), notes()] },
        { key: 'movement', kind: 'fact', label: T('Stock movement', '入出庫'), title: 'reason', fields: [
          F('reason', 'text', 'Reason', '理由'), F('item', 'ref', 'Item', '品目', { ref: 'item' }), F('kind', 'choice', 'In or out', '区分', { options: [T('In', '入庫'), T('Out', '出庫')] }),
          F('quantity', 'number', 'Quantity', '数量'), F('on', 'date', 'Date', '日付')] },
        { key: 'count', kind: 'fact', label: T('Stock count', '棚卸'), title: 'place', fields: [
          F('place', 'text', 'Place', '保管場所'), F('item', 'ref', 'Item', '品目', { ref: 'item' }), F('quantity', 'number', 'Counted', '数えた数'), F('on', 'date', 'Counted on', '棚卸日'), F('who', 'text', 'Counted by', '数えた人'), notes()] },
        { key: 'item', kind: 'resource', label: T('Item', '品目'), title: 'name', fields: [
          F('name', 'text', 'Item name', '品名'), F('code', 'text', 'Code', '品番'), F('supplier', 'ref', 'Supplier', '仕入先', { ref: 'supplier' }), F('unit', 'text', 'Unit', '単位'),
          F('price', 'money', 'Unit price', '単価'), F('safety', 'number', 'Safety level', '安全在庫'), notes()] },
        { key: 'supplier', kind: 'party', label: T('Supplier', '仕入先'), title: 'name', fields: [
          F('name', 'text', 'Supplier name', '仕入先名'), F('terms', 'text', 'Terms', '取引条件'), F('lead_days', 'number', 'Lead time in days', '納期（日）'),
          F('email', 'text', 'Email', 'メール', { format: 'email' }), F('phone', 'text', 'Phone', '電話', { format: 'phone' }), notes()] },
      ],
      norms: [{ key: 'order_total', label: T('Order total', '発注の合計'), on: 'order', derive: 'total', expr: 'price * quantity', version: 1 }],
      screens: [
        { key: 'orders', type: 'order', label: T('Purchase orders', '発注'), icon: 'lucide:shopping-cart', group: 'status', date: 'due_on', columns: ['supplier', 'item', 'quantity', 'total', 'status', 'due_on'],
          metrics: [
            { key: 'to_order', label: T('To order', '発注前'), filter: [{ field: 'status', is: [ORDER.draft] }] },
            { key: 'on_order', label: T('On order', '入荷待ちの金額'), sum: 'total', filter: [{ field: 'status', is: [ORDER.ordered, ORDER.part] }] }] },
        { key: 'receipts', type: 'receipt', label: T('Goods received', '入荷'), icon: 'lucide:package-check', date: 'on', columns: ['order', 'item', 'quantity', 'on'] },
        { key: 'movements', type: 'movement', label: T('Stock movements', '入出庫'), icon: 'lucide:arrow-left-right', date: 'on', columns: ['item', 'kind', 'quantity', 'on'] },
        { key: 'counts', type: 'count', label: T('Stock counts', '棚卸'), icon: 'lucide:clipboard-check', date: 'on', columns: ['item', 'quantity', 'on', 'who'] },
        { key: 'items', type: 'item', label: T('Items', '品目'), icon: 'lucide:boxes', columns: ['code', 'supplier', 'unit', 'price', 'safety'], order: [{ column: 'name' }] },
        { key: 'suppliers', type: 'supplier', label: T('Suppliers', '仕入先'), columns: ['terms', 'lead_days', 'email', 'phone'], order: [{ column: 'name' }] },
      ],
    },
  ],
};

/** The templates offered when a Sustainment is created, in order. */
export const BUSINESS_TEMPLATES: readonly BusinessTemplate[] = [CRM, ACCOUNTING, HR, INVENTORY];

/** A template's text in the person's language: Japanese for 'ja', else English. */
export function say(text: Text, locale: string): string {
  return locale === 'ja' ? text.ja : text.en;
}

/** The template a function started from, while Clayware still hands it out. */
export function templateOf(key: string | null): FunctionTemplate | null {
  return key === null ? null : BUSINESS_TEMPLATES.flatMap((b) => b.functions).find((f) => f.key === key) ?? null;
}

/** The definition a function template starts a function with, in the
 *  person's language. */
export function definitionFromTemplate(tpl: FunctionTemplate, locale: string): FunctionDefinition {
  const tr = (text: Text) => say(text, locale);
  const filters = (list: FilterTemplate[] | undefined): ScreenFilter[] | undefined => list?.map((f) => ({ field: f.field, is: f.is.map(tr) }));
  const def = emptyDefinition(tr(tpl.intent));
  for (const [section, lines] of Object.entries(tpl.sections)) def.sections[section as DefinitionSection] = lines.map(tr);
  def.types = tpl.types.map((type) => ({
    ...type, label: tr(type.label),
    fields: type.fields.map(({ options, ...f }) => ({ ...f, label: tr(f.label), ...(options ? { options: options.map(tr) } : {}) })),
  }));
  def.norms = (tpl.norms ?? []).map((n) => ({ ...n, label: tr(n.label) }));
  def.matches = (tpl.matches ?? []).map((m) => ({ ...m, label: tr(m.label) }));
  def.views = (tpl.views ?? []).map((v) => ({ ...v, label: tr(v.label), ...(v.where ? { where: v.where.replaceAll('"VOID"', JSON.stringify(tr(BILL.void))) } : {}) }));
  def.approvals = (tpl.approvals ?? []).map((a) => ({ ...a, label: tr(a.label), steps: a.steps.map((st) => ({ ...st, label: tr(st.label) })) }));
  def.screens = tpl.screens.map(({ filter, metrics, labels, ...s }) => ({
    ...s, label: tr(s.label),
    ...(filter ? { filter: filters(filter) } : {}),
    ...(metrics ? { metrics: metrics.map(({ filter: of, ...m }) => ({ ...m, label: tr(m.label), ...(of ? { filter: filters(of) } : {}) })) } : {}),
    ...(labels ? { labels: Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, tr(v)])) } : {}),
  }));
  return def;
}
