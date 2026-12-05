'use strict';

const energyInstruments = Object.freeze({
  'BR/USD': { biquote: 'UKOIL', oanda: 'BCO_USD', digits: 3, pip: 0.01, units: 1000, demo: 75 },
  'XNG/USD': { biquote: 'XNGUSD', oanda: 'NATGAS_USD', digits: 3, pip: 0.001, units: 10000, demo: 3.5 },
  'XTI/USD': { biquote: 'USOIL', oanda: 'WTICO_USD', digits: 3, pip: 0.01, units: 1000, demo: 70 },
});

const cryptoInstruments = Object.freeze({
  'BTC/USD': { digits: 2, pip: 0.01, units: 1, demo: 60000, oanda: 'BTC_USD', peer: 'ETH/USD' },
  'ETH/USD': { digits: 2, pip: 0.01, units: 1, demo: 2000, oanda: 'ETH_USD' },
});
const specialInstruments = { ...energyInstruments, ...cryptoInstruments };

const replayArchivePairs = Object.freeze([
  'USD/JPY', 'GBP/USD', 'USD/CAD', 'AUD/USD', 'USD/CHF', 'AUD/JPY',
  'GBP/AUD', 'EUR/GBP', 'NZD/USD', 'XAU/USD', 'XAG/USD',
  'EUR/USD',
  'AUD/CAD',
  'AUD/CHF',
  'AUD/NZD',
  'CAD/CHF',
  'CAD/JPY',
  'CHF/JPY',
  'EUR/CAD',
  'EUR/JPY',
  'EUR/NZD',
  'GBP/CAD',
  'GBP/CHF',
  'GBP/JPY',
  'GBP/NZD',
  'NZD/CAD',
  'NZD/CHF',
  'NZD/JPY',
]);

const instrumentGroups = [
  ['外匯', [
    ['USD/JPY', '美元 / 日圓'],
    ['AUD/USD', '澳幣 / 美元'],
    ['EUR/USD', '歐元 / 美元'],
    ['GBP/USD', '英鎊 / 美元'],
    ['NZD/USD', '紐幣 / 美元'],
    ['USD/CAD', '美元 / 加幣'],
    ['USD/CHF', '美元 / 瑞郎'],
    ['AUD/CAD', '澳幣 / 加幣'],
    ['AUD/CHF', '澳幣 / 瑞郎'],
    ['AUD/JPY', '澳幣 / 日圓'],
    ['AUD/NZD', '澳幣 / 紐幣'],
    ['CAD/CHF', '加幣 / 瑞郎'],
    ['CAD/JPY', '加幣 / 日圓'],
    ['CHF/JPY', '瑞郎 / 日圓'],
    ['EUR/CAD', '歐元 / 加幣'],
    ['EUR/GBP', '歐元 / 英鎊'],
    ['EUR/JPY', '歐元 / 日圓'],
    ['EUR/NZD', '歐元 / 紐幣'],
    ['GBP/AUD', '英鎊 / 澳幣'],
    ['GBP/CAD', '英鎊 / 加幣'],
    ['GBP/CHF', '英鎊 / 瑞郎'],
    ['GBP/JPY', '英鎊 / 日圓'],
    ['GBP/NZD', '英鎊 / 紐幣'],
    ['NZD/CAD', '紐幣 / 加幣'],
    ['NZD/CHF', '紐幣 / 瑞郎'],
    ['NZD/JPY', '紐幣 / 日圓'],
    ['USD/CNH', '美元 / 離岸人民幣'],
    ['USD/HKD', '美元 / 港幣'],
    ['USD/MXN', '美元 / 墨西哥披索'],
    ['USD/NOK', '美元 / 挪威克朗'],
    ['USD/PLN', '美元 / 波蘭茲羅提'],
    ['USD/SEK', '美元 / 瑞典克朗'],
    ['USD/SGD', '美元 / 新加坡幣'],
    ['USD/ZAR', '美元 / 南非蘭特'],
  ]],
  ['貴金屬', [
    ['XAU/USD', '黃金 / 美元'],
    ['XAG/USD', '白銀 / 美元'],
  ]],
  ['加密貨幣', [['BTC/USD', '比特幣 / 美元']]],
  ['能源', [
    ['BR/USD', '布蘭特原油 / 美元'],
    ['XNG/USD', '天然氣 / 美元'],
    ['XTI/USD', 'WTI 原油 / 美元'],
  ]],
];

(() => {

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = instrumentGroups;
    module.exports.specialInstruments = specialInstruments;
    return;
  }

  if (typeof document === 'undefined') return;
  for (const id of ['pair', 'rp-pair']) {
    const select = document.getElementById(id);
    if (!select) continue;
    for (const [label, instruments] of instrumentGroups) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const [pair, name] of instruments) {
        group.append(new Option(id === 'pair' ? `${pair} · ${name}` : pair, pair));
      }
      select.append(group);
    }
  }
})();
