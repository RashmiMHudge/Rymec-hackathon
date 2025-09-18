require('dotenv').config();
const express = require('express');
const stripe = require('stripe')(process.env.STRIPE_SECRET);
const cors = require('cors');
const path = require('path');
const bodyParser = require('body-parser');
const nodemailer = require('nodemailer');
const twilio = require('twilio');

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

// Only parse JSON for non-webhook routes
app.use((req, res, next) => {
  if (req.originalUrl === '/webhook') next();
  else express.json()(req, res, next);
});

// ---------- Gmail setup ----------
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS },
});

//  Verify Gmail immediately
transporter.verify()
  .then(() => console.log(' Gmail ready'))
  .catch(err => console.error(' Gmail verification failed:', err.message));

// ---------- Twilio setup ----------
const twilioClient = twilio(process.env.TWILIO_SID, process.env.TWILIO_AUTH);
const whatsappFrom = process.env.TWILIO_WHATSAPP_FROM;

//  Verify Twilio immediately
twilioClient.api.accounts(process.env.TWILIO_SID).fetch()
  .then(account => console.log('Twilio ready:', account.friendlyName))
  .catch(err => console.error(' Twilio error:', err.message));


// ---------- Stripe Checkout ----------
app.post('/create-checkout-session', async (req, res) => {
  const { email, whatsapp } = req.body;

  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'inr',
          product_data: { name: 'Pro Plan (Personalised)' },
          unit_amount: 39900, // ₹399 in paisa
        },
        quantity: 1,
      }],
      mode: 'payment',
      customer_email: email,
      metadata: { whatsapp_number: whatsapp },
      success_url: 'http://localhost:3000/success.html',
      cancel_url: 'http://localhost:3000/cancel.html',
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Stripe Webhook ----------
app.post('/webhook', bodyParser.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
  } catch (err) {
    console.error('Webhook verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const email = session.customer_email;
    const userWhatsApp = session.metadata?.whatsapp_number;
    const amount = (session.amount_total / 100).toFixed(2);
    const currency = session.currency.toUpperCase();

    // Send email receipt
    const html = `
      <h2>Receipt</h2>
      <p>Amount: ${amount} ${currency}</p>
      <p>Thank you for your payment!</p>
      <p>You can now enjoy all premium features on LifeStyleAI Pro.</p>
      <p>Visit: <a href="http://localhost:3000">LifeStyle AI</a></p>
      <br><p>Best regards,<br>LifeStyle AI Team</p>
    `;

    try {
      await transporter.sendMail({ from: `"LifeStyle AI" <${process.env.GMAIL_USER}>`, to: email, subject: 'Your Receipt', html });
      console.log('Email sent to', email);
    } catch (err) { console.error(' Email failed:', err); }

    // Send WhatsApp receipt
    try {
  await twilioClient.messages.create({
    from: whatsappFrom,                  // must be your Twilio WhatsApp sandbox number, e.g., "whatsapp:+14155238886"
    to: `whatsapp:${userWhatsApp}`,      // prepend "whatsapp:" to recipient number
    body: `Receipt: Amount ${amount} ${currency}. Thank you! Enjoy your Pro Plan.`
  });
  console.log('WhatsApp sent to', userWhatsApp);
} catch (err) {
  console.error('WhatsApp failed:', err);
}

    res.json({ received: true });
  }
});

app.listen(process.env.PORT, () => console.log(`Server running on port ${process.env.PORT}`));
