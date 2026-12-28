import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

const en = {
  app: { name: 'CyberKaaval', tagline: 'Evidence-first cybercrime investigation assistant', banner: 'Demo · Synthetic data only · No official complaint is filed' },
  nav: {
    home: 'Home', signIn: 'Sign in', signOut: 'Sign out', mySubmissions: 'My submissions', newComplaint: 'New complaint', track: 'Track status', settings: 'Settings',
    cases: 'Case queue', review: 'Review queue', language: 'தமிழ்',
  },
  landing: {
    headline: 'Which figure belongs in the report, and why?',
    body: 'CyberKaaval organises complaints, receipts, statements and chat screenshots into a cited timeline. Gemini proposes; the investigator decides.',
    report: 'Report a demo incident', staff: 'Investigator sign-in', sample: 'Explore sample case',
    f1: 'Every finding links to its source', f2: 'Tamil, English and Tanglish', f3: 'Says when the evidence is not enough',
  },
  auth: { email: 'Email', password: 'Password', name: 'Name', register: 'Create citizen account', haveAccount: 'Already have an account? Sign in', noAccount: 'New here? Create a citizen account', demo: 'Demo shortcuts', expired: 'Your session expired. Please sign in again.' },
  roles: { citizen: 'Citizen', investigator: 'Investigator', reviewer: 'Reviewing officer', investigator2: 'Unrelated investigator', sample: 'Read-only sample' },
  status: {
    submitted: 'Submitted', under_review: 'Under review', awaiting_citizen: 'Awaiting your reply', report_in_progress: 'Report in progress', closed_demo: 'Closed (demo)',
    draft: 'Draft', in_review: 'In review', awaiting_clarification: 'Awaiting clarification', pending_approval: 'Pending approval', approved: 'Approved for demo', returned: 'Returned for revision',
    pending: 'Pending', queued: 'Queued', processing: 'Processing', done: 'Processed', needs_review: 'Needs manual review', failed: 'Failed',
    accepted: 'Accepted', rejected: 'Rejected', corrected: 'Corrected',
  },
  category: { investment_fraud: 'Investment fraud', job_scam: 'Job scam', impersonation: 'Impersonation', payment_dispute: 'Payment dispute', harassment: 'Harassment', other: 'Other' },
  citizen: {
    chat: 'Chat with CyberKaaval', manual: 'Fill the form', upload: 'Upload evidence', reviewSubmit: 'Review and submit', apply: 'Apply suggestions', edit: 'Edit', dismiss: 'Dismiss',
    suggested: 'Suggested from your message', confirm: 'I confirm all details and files are fictional and may be processed by Google Gemini for this demo.',
    submit: 'Submit demo complaint', submitted: 'Submitted. Your internal tracking ID is', ack: 'Download acknowledgement', history: 'Status history', yourComplaint: 'Your complaint', files: 'Files', none: 'You have no submissions yet.', reply: 'Send reply',
    describe: 'Describe what happened', amount: 'Amount paid (optional)', date: 'Approximate date', platform: 'Platform', unknown: 'Unknown is fine', dropHere: 'Drag files here or choose from your device',
    larger: 'Larger text', contrast: 'High contrast', assisted: 'Assisted entry (helper is typing for someone)', saved: 'Draft saved', saving: 'Saving…', deleteDraft: 'Delete draft', deleteDraftTitle: 'Delete this draft?', deleteDraftBody: 'The draft, its chat with CyberKaaval and any files you uploaded to it will be removed. This cannot be undone.', draftDeleted: 'Draft deleted',
  },
  ws: {
    overview: 'Overview', evidence: 'Evidence', transactions: 'Transactions', timeline: 'Timeline', graph: 'Link graph', ask: 'Ask CyberKaaval', reports: 'Reports', activity: 'Activity',
    reported: 'Reported by complainant', out: 'Total out (statement)', in: 'Total in (statement)', net: 'Net outflow', showCalc: 'Show calculation', hideCalc: 'Hide calculation',
    missing: 'Missing information', next: 'Next steps', pendingReviews: 'Pending reviews', source: 'Source', closeSource: 'Close source', noSource: 'Select a source chip to inspect the original file.',
    accept: 'Accept', reject: 'Reject', correct: 'Correct', reason: 'Reason', original: 'Original', translation: 'Translation',
    allegation: 'Allegation', record: 'Checked record', calculation: 'Calculation', hypothesis: 'Hypothesis', gap: 'Gap',
    newThread: 'New thread', send: 'Ask', stop: 'Stop', retry: 'Retry', copy: 'Copy with citations', addReport: 'Add to draft report', thinking: 'Retrieving case records and checking citations…',
    insufficient: 'Insufficient evidence', partial: 'Partly supported', supported: 'Supported by sources', withheld: 'Withheld: not supported by the cited sources',
    clarify: 'Request clarification', note: 'Private note', notes: 'Private notes (never shown to the citizen)', filters: 'Filters', reset: 'Reset filters', empty: 'No cases match these filters.',
  },
  common: { loading: 'Loading…', retry: 'Retry', error: 'Something went wrong', save: 'Save', cancel: 'Cancel', delete: 'Delete', confirmDelete: 'Delete this? This cannot be undone.', back: 'Back', offline: 'You appear to be offline.', denied: 'You do not have access to this page.', search: 'Search' },
  mode: { local: 'Local demo mode (labelled fixtures, no live model)', live: 'Live Gemini' },
}

type Dict = typeof en

const ta: Dict = {
  app: { name: 'சைபர்காவல்', tagline: 'சான்றுகளை முன்னிறுத்தும் சைபர் குற்ற விசாரணை உதவியாளர்', banner: 'டெமோ · கற்பனைத் தரவு மட்டும் · அதிகாரப்பூர்வ புகார் பதிவு செய்யப்படாது' },
  nav: {
    home: 'முகப்பு', signIn: 'உள்நுழை', signOut: 'வெளியேறு', mySubmissions: 'என் புகார்கள்', newComplaint: 'புதிய புகார்', track: 'நிலை அறிய', settings: 'அமைப்புகள்',
    cases: 'வழக்குப் பட்டியல்', review: 'பரிசீலனைப் பட்டியல்', language: 'English',
  },
  landing: {
    headline: 'அறிக்கையில் எந்தத் தொகை இடம்பெற வேண்டும், ஏன்?',
    body: 'புகார், ரசீது, வங்கி அறிக்கை, உரையாடல் படங்கள் ஆகியவற்றை ஆதாரத்துடன் கூடிய காலவரிசையாக சைபர்காவல் ஒழுங்குபடுத்துகிறது. Gemini பரிந்துரைக்கிறது; விசாரணையாளர் முடிவு செய்கிறார்.',
    report: 'டெமோ சம்பவத்தைப் புகாரளி', staff: 'விசாரணையாளர் உள்நுழைவு', sample: 'மாதிரி வழக்கைப் பார்',
    f1: 'ஒவ்வொரு கண்டுபிடிப்பும் மூலத்துடன் இணைக்கப்படுகிறது', f2: 'தமிழ், ஆங்கிலம், தங்கிலீஷ்', f3: 'சான்று போதாதபோது வெளிப்படையாகச் சொல்கிறது',
  },
  auth: { email: 'மின்னஞ்சல்', password: 'கடவுச்சொல்', name: 'பெயர்', register: 'குடிமகன் கணக்கை உருவாக்கு', haveAccount: 'ஏற்கனவே கணக்கு உள்ளதா? உள்நுழைக', noAccount: 'புதியவரா? குடிமகன் கணக்கை உருவாக்குக', demo: 'டெமோ குறுக்குவழிகள்', expired: 'உங்கள் அமர்வு முடிந்தது. மீண்டும் உள்நுழையவும்.' },
  roles: { citizen: 'குடிமகன்', investigator: 'விசாரணையாளர்', reviewer: 'பரிசீலனை அதிகாரி', investigator2: 'தொடர்பில்லாத விசாரணையாளர்', sample: 'படிக்க மட்டும் மாதிரி' },
  status: {
    submitted: 'சமர்ப்பிக்கப்பட்டது', under_review: 'பரிசீலனையில்', awaiting_citizen: 'உங்கள் பதிலுக்காகக் காத்திருக்கிறது', report_in_progress: 'அறிக்கை தயாராகிறது', closed_demo: 'முடிந்தது (டெமோ)',
    draft: 'வரைவு', in_review: 'பரிசீலனையில்', awaiting_clarification: 'விளக்கம் எதிர்பார்க்கப்படுகிறது', pending_approval: 'ஒப்புதலுக்காக', approved: 'டெமோவுக்கு ஒப்புதல்', returned: 'திருத்தத்திற்குத் திருப்பப்பட்டது',
    pending: 'நிலுவையில்', queued: 'வரிசையில்', processing: 'செயலாக்கத்தில்', done: 'செயலாக்கப்பட்டது', needs_review: 'கைமுறைச் சரிபார்ப்பு தேவை', failed: 'தோல்வி',
    accepted: 'ஏற்கப்பட்டது', rejected: 'நிராகரிக்கப்பட்டது', corrected: 'திருத்தப்பட்டது',
  },
  category: { investment_fraud: 'முதலீட்டு மோசடி', job_scam: 'வேலை மோசடி', impersonation: 'ஆள்மாறாட்டம்', payment_dispute: 'கட்டணத் தகராறு', harassment: 'துன்புறுத்தல்', other: 'மற்றவை' },
  citizen: {
    chat: 'சைபர்காவலுடன் உரையாடு', manual: 'படிவத்தை நிரப்பு', upload: 'சான்றுகளைப் பதிவேற்று', reviewSubmit: 'சரிபார்த்துச் சமர்ப்பி', apply: 'பரிந்துரைகளைப் பயன்படுத்து', edit: 'திருத்து', dismiss: 'நிராகரி',
    suggested: 'உங்கள் செய்தியிலிருந்து பரிந்துரைக்கப்பட்டவை', confirm: 'அனைத்து விவரங்களும் கோப்புகளும் கற்பனையானவை; இந்த டெமோவுக்காக Google Gemini செயலாக்கலாம் என்பதை உறுதிப்படுத்துகிறேன்.',
    submit: 'டெமோ புகாரைச் சமர்ப்பி', submitted: 'சமர்ப்பிக்கப்பட்டது. உங்கள் உள் கண்காணிப்பு எண்', ack: 'ஒப்புகையைப் பதிவிறக்கு', history: 'நிலை வரலாறு', yourComplaint: 'உங்கள் புகார்', files: 'கோப்புகள்', none: 'இன்னும் புகார்கள் இல்லை.', reply: 'பதில் அனுப்பு',
    describe: 'என்ன நடந்தது என்பதை விவரிக்கவும்', amount: 'செலுத்திய தொகை (விருப்பம்)', date: 'தோராயமான தேதி', platform: 'தளம்', unknown: 'தெரியவில்லை என்றாலும் பரவாயில்லை', dropHere: 'கோப்புகளை இங்கே இழுக்கவும் அல்லது தேர்ந்தெடுக்கவும்',
    larger: 'பெரிய எழுத்து', contrast: 'அதிக வேறுபாடு', assisted: 'உதவியுடன் பதிவு (உதவியாளர் தட்டச்சு செய்கிறார்)', saved: 'வரைவு சேமிக்கப்பட்டது', saving: 'சேமிக்கிறது…', deleteDraft: 'வரைவை நீக்கு', deleteDraftTitle: 'இந்த வரைவை நீக்கவா?', deleteDraftBody: 'இந்த வரைவு, சைபர்காவலுடனான உரையாடல், நீங்கள் பதிவேற்றிய கோப்புகள் அனைத்தும் நீக்கப்படும். இதைத் திரும்பப் பெற முடியாது.', draftDeleted: 'வரைவு நீக்கப்பட்டது',
  },
  ws: {
    overview: 'கண்ணோட்டம்', evidence: 'சான்றுகள்', transactions: 'பரிவர்த்தனைகள்', timeline: 'காலவரிசை', graph: 'இணைப்பு வரைபடம்', ask: 'சைபர்காவலிடம் கேள்', reports: 'அறிக்கைகள்', activity: 'செயல்பாடு',
    reported: 'புகார்தாரர் கூறியது', out: 'மொத்தம் வெளியே (அறிக்கை)', in: 'மொத்தம் உள்ளே (அறிக்கை)', net: 'நிகர வெளியேற்றம்', showCalc: 'கணக்கீட்டைக் காட்டு', hideCalc: 'கணக்கீட்டை மறை',
    missing: 'இல்லாத தகவல்கள்', next: 'அடுத்த படிகள்', pendingReviews: 'நிலுவைச் சரிபார்ப்புகள்', source: 'மூலம்', closeSource: 'மூலத்தை மூடு', noSource: 'மூலக் கோப்பைப் பார்க்க ஒரு மூலக் குறியைத் தேர்ந்தெடுக்கவும்.',
    accept: 'ஏற்கவும்', reject: 'நிராகரி', correct: 'திருத்து', reason: 'காரணம்', original: 'மூலம்', translation: 'மொழிபெயர்ப்பு',
    allegation: 'குற்றச்சாட்டு', record: 'சரிபார்க்கப்பட்ட பதிவு', calculation: 'கணக்கீடு', hypothesis: 'அனுமானம்', gap: 'இடைவெளி',
    newThread: 'புதிய உரையாடல்', send: 'கேள்', stop: 'நிறுத்து', retry: 'மீண்டும் முயல்', copy: 'மேற்கோள்களுடன் நகலெடு', addReport: 'வரைவு அறிக்கையில் சேர்', thinking: 'வழக்குப் பதிவுகளைத் தேடி மேற்கோள்களைச் சரிபார்க்கிறது…',
    insufficient: 'சான்று போதவில்லை', partial: 'பகுதியாக ஆதரிக்கப்பட்டது', supported: 'மூலங்களால் ஆதரிக்கப்பட்டது', withheld: 'நிறுத்தி வைக்கப்பட்டது: மேற்கோள் மூலங்கள் ஆதரிக்கவில்லை',
    clarify: 'விளக்கம் கோரு', note: 'தனிப்பட்ட குறிப்பு', notes: 'தனிப்பட்ட குறிப்புகள் (குடிமகனுக்குக் காட்டப்படாது)', filters: 'வடிகட்டிகள்', reset: 'வடிகட்டிகளை அழி', empty: 'இந்த வடிகட்டிகளுக்கு வழக்குகள் இல்லை.',
  },
  common: { loading: 'ஏற்றுகிறது…', retry: 'மீண்டும் முயல்', error: 'ஏதோ தவறு நடந்தது', save: 'சேமி', cancel: 'ரத்து', delete: 'நீக்கு', confirmDelete: 'இதை நீக்கவா? இதைத் திரும்பப் பெற முடியாது.', back: 'பின்', offline: 'இணைய இணைப்பு இல்லை போல் தெரிகிறது.', denied: 'இந்தப் பக்கத்தை அணுக உங்களுக்கு அனுமதி இல்லை.', search: 'தேடு' },
  mode: { local: 'உள்ளூர் டெமோ முறை (குறிக்கப்பட்ட மாதிரிகள், நேரடி மாதிரி இல்லை)', live: 'நேரடி Gemini' },
}

const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('ck-lang') : null

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ta: { translation: ta } },
  lng: saved === 'ta' ? 'ta' : 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
})

i18n.on('languageChanged', (lng) => {
  localStorage.setItem('ck-lang', lng)
  document.documentElement.lang = lng
})
document.documentElement.lang = i18n.language

export default i18n
