'use strict';
// One place for what each plan costs and includes. The database names are older than the sales names.
const PLANS = {
  FREE:       { name: 'Free',    monthlyReports: null, modules: null, teams: null, trading: false }, // limited by trialMax
  STARTER:    { name: 'Analyst', monthlyReports: 50,   modules: ['STATEMENTS', 'ACCOUNTING', 'AUDIT'], teams: ['finance'], trading: false, prices: { month: 6900, year: 69000 } },
  PRO:        { name: 'Desk',    monthlyReports: 300,  modules: null, teams: null, trading: false, prices: { month: 19900, year: 199000 } },
  ENTERPRISE: { name: 'Firm',    monthlyReports: null, modules: null, teams: null, trading: true },
};

/** What Checkout can sell. Firm is set up by sales. */
const SELLABLE = { analyst: 'STARTER', desk: 'PRO' };

const lookupKey = (plan, interval) => `nexgen_${PLANS[plan].name.toLowerCase()}_${interval}ly_usd`;

module.exports = { PLANS, SELLABLE, lookupKey };
