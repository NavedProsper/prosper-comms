/**
 * Reference outreach templates and the approved company profile.
 *
 * Rules:
 *  - Templates contain {{placeholders}}. When a placeholder has no value, the
 *    whole line containing it is dropped, so no business detail is ever made up.
 *  - Commission figures, partnership terms, phone numbers and the website are
 *    BLANK by default. Management fills them in Settings → Company Profile and
 *    ticks "approved" before they are used.
 *  - Claude is told to use only the approved profile and these templates.
 */

export const EMAIL_PURPOSES = [
  'New B2B Partnership Introduction',
  'Introduction to Prosper Overseas',
  'Education Consultant Partnership Proposal',
  'Follow-up on Initial Introduction',
  'Follow-up After No Response',
  'Follow-up After Positive Response',
  'Request for Partnership Discussion',
  'Request for Meeting / Appointment',
  'Follow-up on Pending Documents or Information',
  'General Business Communication',
] as const;
export type EmailPurpose = (typeof EMAIL_PURPOSES)[number];

export interface CompanyProfile {
  approved: boolean;
  company_name: string;
  legal_entity: string;
  location: string;
  company_intro: string;
  services: string;
  destinations: string;
  partner_support: string;
  partnership_offer: string;   // commission / terms – management only
  sender_title: string;
  phone: string;
  email: string;
  website: string;
  meeting_options: string;
}

export const DEFAULT_PROFILE: CompanyProfile = {
  approved: false,
  company_name: 'Prosper Overseas',
  legal_entity: 'a division of Prosper Education Pvt. Ltd.',
  location: 'Hyderabad',
  company_intro:
    'Prosper Overseas is an international education recruitment company based in Hyderabad. We work with education consultants to help their students secure admission to universities abroad.',
  services: '',
  destinations: '',
  partner_support: '',
  partnership_offer: '',
  sender_title: 'B2B Partnerships',
  phone: '',
  email: '',
  website: '',
  meeting_options: 'a short phone or video call, or a visit to your office in {{city}}',
};

export interface TemplateSeed { purpose: EmailPurpose; subject: string; body: string }

const SIGN = `Warm regards,
{{employee_name}}
{{sender_title}}
{{company_name}} ({{legal_entity}})
Phone: {{phone}}
Email: {{email}}
Website: {{website}}`;

export const TEMPLATE_SEEDS: TemplateSeed[] = [
  {
    purpose: 'New B2B Partnership Introduction',
    subject: 'Partnership opportunity for {{company_name_consultant}} – {{company_name}}',
    body: `Dear {{greeting_name}},

I hope you are doing well. My name is {{employee_name}}, and I work with the partnerships team at {{company_name}} ({{legal_entity}}).

I came across {{company_name_consultant}}{{branch_phrase}} and the work your team does in guiding students in {{city}} towards their study-abroad plans. We would be glad to explore working together.

{{company_intro}}
We support students applying to: {{destinations}}.
Our services include: {{services}}.
For our partner consultants, we provide: {{partner_support}}.
{{partnership_offer}}

If this sounds useful, I would be happy to share more details or set up a short call at a time that suits you.

Thank you for your time, and I look forward to hearing from you.

${SIGN}`,
  },
  {
    purpose: 'Introduction to Prosper Overseas',
    subject: 'Introducing {{company_name}} – {{location}}',
    body: `Dear {{greeting_name}},

Greetings from {{company_name}}.

I am writing to briefly introduce our organisation to the team at {{company_name_consultant}}.

{{company_intro}}
Study destinations we work with: {{destinations}}.
Our services include: {{services}}.

We value long-term relationships with education consultants, and we would be glad to be a reliable point of support for your students' applications.

Please let me know if you would like any further information about us.

${SIGN}`,
  },
  {
    purpose: 'Education Consultant Partnership Proposal',
    subject: 'Partnership proposal for {{company_name_consultant}}',
    body: `Dear {{greeting_name}},

Thank you for your time. Following our introduction, I would like to share how a partnership between {{company_name_consultant}} and {{company_name}} could work.

{{company_intro}}
Study destinations: {{destinations}}.
What we offer partners: {{partner_support}}.
{{partnership_offer}}

The next step would simply be a short discussion so we can understand your student profile and answer any questions you have. After that, we can share the partnership documents for your review.

Please let me know a convenient time, and I will arrange it.

${SIGN}`,
  },
  {
    purpose: 'Follow-up on Initial Introduction',
    subject: 'Re: {{previous_subject}}',
    body: `Dear {{greeting_name}},

I hope you are well. I am following up on my email of {{previous_date}} about a possible partnership between {{company_name_consultant}} and {{company_name}}.

I understand you have a busy schedule, so I wanted to check whether you had a chance to look at it. If it would help, I can send a short summary of how we work with partner consultants.

I would be glad to hear your thoughts whenever convenient.

${SIGN}`,
  },
  {
    purpose: 'Follow-up After No Response',
    subject: 'Re: {{previous_subject}}',
    body: `Dear {{greeting_name}},

I am writing once more regarding my earlier message on {{previous_date}}. I do not want to fill your inbox, so this will be my last follow-up for now.

If partnering with {{company_name}} could be useful for {{company_name_consultant}} at any point, please feel free to reply to this email and I will be happy to help.

Wishing you and your team a successful intake season.

${SIGN}`,
  },
  {
    purpose: 'Follow-up After Positive Response',
    subject: 'Re: {{previous_subject}}',
    body: `Dear {{greeting_name}},

Thank you for your reply and for your interest in working with {{company_name}}. We appreciate it.

As a next step, I would suggest {{meeting_options}}, so that we can understand your requirements and explain how our partnership works in practice.

Please let me know a day and time that works for you this week or next.

${SIGN}`,
  },
  {
    purpose: 'Request for Partnership Discussion',
    subject: 'Partnership discussion – {{company_name}} and {{company_name_consultant}}',
    body: `Dear {{greeting_name}},

I hope you are doing well. I would like to request a short discussion with you about a possible partnership between {{company_name_consultant}} and {{company_name}}.

The discussion would cover the destinations and institutions we work with, how we support partner consultants and their students, and any questions you may have.

It should take about 20–30 minutes. Please let me know a convenient time.

${SIGN}`,
  },
  {
    purpose: 'Request for Meeting / Appointment',
    subject: 'Meeting request – {{company_name}}',
    body: `Dear {{greeting_name}},

I would be grateful for an opportunity to meet you and the team at {{company_name_consultant}}.

We can arrange {{meeting_options}}, whichever is more convenient for you.

Please let me know a suitable date and time, and I will confirm the meeting.

${SIGN}`,
  },
  {
    purpose: 'Follow-up on Pending Documents or Information',
    subject: 'Re: {{previous_subject}}',
    body: `Dear {{greeting_name}},

I hope you are well. I am following up on the information we discussed earlier for our partnership process.

Whenever convenient, could you please share the pending details with us? If anything is unclear, or if you need any information from our side, please let me know and I will help straight away.

Thank you for your support.

${SIGN}`,
  },
  {
    purpose: 'General Business Communication',
    subject: '{{company_name}} – {{company_name_consultant}}',
    body: `Dear {{greeting_name}},

I hope you are doing well.

[Write your message here.]

Please feel free to contact me if you have any questions.

${SIGN}`,
  },
];

/** Replace {{key}}; drop any line whose placeholder has no value. */
export function renderTemplate(text: string, vars: Record<string, string | undefined | null>): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    let missing = false;
    const rendered = line.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
      const v = vars[k];
      if (v == null || String(v).trim() === '') { missing = true; return ''; }
      return String(v);
    });
    if (!missing) out.push(rendered);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
