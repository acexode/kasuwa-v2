import { DesignSettings, newBlockId, type Block, type Design, type LeafBlock } from './design';

export type StarterTemplate = { id: string; name: string; description: string; category: 'newsletter' | 'promotion' | 'announcement' | 'welcome' | 'event' | 'plain'; subject: string; preheader: string; design: Design };

const id = newBlockId;
const text = (html: string, align?: 'left' | 'center' | 'right'): LeafBlock => ({ id: id(), type: 'text', html, ...(align ? { align } : {}) });
const button = (label: string, background = '#0B6E4F'): LeafBlock => ({ id: id(), type: 'button', label, href: 'https://', background, color: '#FFFFFF', align: 'center' });
const spacer = (height = 16): LeafBlock => ({ id: id(), type: 'spacer', height });
const divider = (): LeafBlock => ({ id: id(), type: 'divider', color: '#D9DEE3' });
const image = (alt: string): LeafBlock => ({ id: id(), type: 'image', src: '', alt, align: 'center' });
const footer = (): LeafBlock => ({ id: id(), type: 'footer', text: 'Your company name · Your street address · City, Country', unsubscribeLabel: 'Unsubscribe' });
const social = (): LeafBlock => ({ id: id(), type: 'social', items: [{ network: 'facebook', url: 'https://' }, { network: 'instagram', url: 'https://' }, { network: 'whatsapp', url: 'https://' }], align: 'center' });
const doc = (blocks: Block[]): Design => ({ v: 1, settings: DesignSettings.parse({}), blocks });

/** Built-in starting points. Ids are stable so a saved campaign can say which one it began from. Images are left empty for the author to fill. */
export function starterTemplates(): StarterTemplate[] {
  return [
    {
      id: 'blank', name: 'Blank', description: 'Start from nothing, with just a footer.', category: 'plain', subject: '', preheader: '',
      design: doc([text('<p>Hello {{person.name.firstName|there}},</p><p></p>'), spacer(24), footer()]),
    },
    {
      id: 'plain-letter', name: 'Plain letter', description: 'Looks like a personal email. Often lands better than designed mail.', category: 'plain', subject: 'A quick note', preheader: '',
      design: doc([text('<p>Hello {{person.name.firstName|there}},</p><p>Write a few short paragraphs here.</p><p>Kind regards,<br>Your name</p>'), footer()]),
    },
    {
      id: 'newsletter', name: 'Monthly newsletter', description: 'Header image, a lead story and two short items.', category: 'newsletter', subject: 'Your monthly update', preheader: 'What happened this month and what is coming next',
      design: doc([image('Header'), text('<h1>This month at a glance</h1><p>Hello {{person.name.firstName|there}}, here is what we have been up to.</p>'), button('Read the full story'), divider(),
        { id: id(), type: 'columns', columns: [[text('<h3>Update one</h3><p>Two lines on the first item.</p>')], [text('<h3>Update two</h3><p>Two lines on the second item.</p>')]] }, divider(), social(), footer()]),
    },
    {
      id: 'promotion', name: 'Offer or promotion', description: 'One offer, one button.', category: 'promotion', subject: 'An offer for you, {{person.name.firstName|friend}}', preheader: 'Ends this Friday',
      design: doc([image('Product or offer'), text('<h1>Your headline here</h1><p>Say what the offer is, who it is for and when it ends, in two or three sentences.</p>', 'center'), button('Get the offer', '#B42318'), spacer(8), text('<p>Offer valid until the end of the week.</p>', 'center'), footer()]),
    },
    {
      id: 'welcome', name: 'Welcome', description: 'A warm first email with the next step.', category: 'welcome', subject: 'Welcome, {{person.name.firstName|friend}}', preheader: 'Here is how to get started',
      design: doc([text('<h1>Welcome aboard</h1><p>Thank you for joining us. Here is how to get started:</p><ol><li>First step</li><li>Second step</li><li>Third step</li></ol>'), button('Get started'), text('<p>Questions? Just reply to this email.</p>'), social(), footer()]),
    },
    {
      id: 'announcement', name: 'Announcement', description: 'News with a short explanation and one link.', category: 'announcement', subject: 'Something new from us', preheader: 'A short announcement',
      design: doc([text('<h2>Big news</h2><p>Explain what is changing and why it helps your reader.</p>'), button('Learn more'), footer()]),
    },
    {
      id: 'event-invite', name: 'Event invitation', description: 'Date, place and a register button.', category: 'event', subject: 'You are invited: {{person.name.firstName|friend}}', preheader: 'Save your seat',
      design: doc([image('Event banner'), text('<h1>You are invited</h1><p><strong>When:</strong> Date and time<br><strong>Where:</strong> Venue or link</p><p>One or two lines on what to expect.</p>'), button('Register now'), footer()]),
    },
  ];
}

export const starterTemplate = (tid: string): StarterTemplate | undefined => starterTemplates().find((t) => t.id === tid);
