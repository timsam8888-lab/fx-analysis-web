//+------------------------------------------------------------------+
//|                                    BrentOpeningRR2_ProDemo.mq5   |
//|  Frozen Baseline: BRUSD M5 `opening` 1:2 (brent-opening-rr2-v1)  |
//|  Native MQL5 EA for Pro Demo ECC Verification & Execution Audit  |
//+------------------------------------------------------------------+
#property copyright "FX-Analysis Audit Baseline"
#property version   "1.00"
#property strict

#include <Trade/Trade.mqh>

//--- Frozen Baseline Inputs (match forward-baseline-brent.json)
input int      InpBrokerUtcOffsetHours = 2;        // Broker Server UTC Offset (2 = UTC+2)
input double   InpRiskPct              = 1.0;      // Risk % per trade (dynamic by equity)
input double   InpMinLotTol            = 1.0;      // Skip if 0.01 lot risk > RiskPct * Tol
input double   InpMaxLot               = 0.10;     // Max Lot Cap
input double   InpAtrSlMult            = 1.5;      // Initial SL = 1.5 * Wilder ATR(14)
input double   InpRR                   = 2.0;      // Fixed Take-Profit R:R = 1:2.0
input int      InpMaxHoldMin           = 240;      // Max Hold Time (minutes, 240 = 4h)
input double   InpDailyLossPct         = 5.0;      // Daily Equity Circuit Breaker (%)
input ulong    InpMagicNumber          = 20261206; // Unique Magic Number
input int      InpDeviationPoints      = 30;       // Max Slippage Deviation (points)
input bool     InpLogIndexSpecsOnInit  = true;     // Also log SPXUSD & NASUSD tick/OrderCalcProfit

CTrade   g_trade;
datetime g_lastBarTime       = 0;
double   g_dayStartEquity    = 0.0;
int      g_lastTwDayId       = -1;
bool     g_dailyHalted       = false;
string   g_gvLastSigKey      = "";
string   g_auditCsvName      = "brent_opening_demo_audit.csv";

//+------------------------------------------------------------------+
//| Log broker spec & OrderCalcProfit verification (ECC Item)        |
//+------------------------------------------------------------------+
void LogSymbolSpecAudit(const string sym)
{
   if(!SymbolSelect(sym, true))
   {
      PrintFormat("[SPEC-AUDIT] %s not found in MarketWatch", sym);
      return;
   }
   int    digits   = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double point    = SymbolInfoDouble(sym, SYMBOL_POINT);
   double tickSize = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   double tickVal  = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double contract = SymbolInfoDouble(sym, SYMBOL_TRADE_CONTRACT_SIZE);
   double minLot   = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double stepLot  = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   long   stopLvl  = SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL);
   double ask      = SymbolInfoDouble(sym, SYMBOL_ASK);
   double profit1  = 0.0;
   bool   okCalc   = (ask > 0.0) && OrderCalcProfit(ORDER_TYPE_BUY, sym, 0.01, ask, ask + 1.0, profit1);

   PrintFormat(
      "[SPEC-AUDIT] %s | digits=%d point=%.5f tickSize=%.5f tickVal=%.4f contract=%.1f minLot=%.2f step=%.2f stopLvl=%d | 0.01lot +1.0pt OrderCalcProfit=%s (%.4f USD)",
      sym, digits, point, tickSize, tickVal, contract, minLot, stepLot, stopLvl,
      okCalc ? "OK" : "FAIL", profit1
   );
}

//+------------------------------------------------------------------+
//| Append audit row to MQL5/Files/brent_opening_demo_audit.csv      |
//+------------------------------------------------------------------+
void WriteAuditCsv(const string evType, const string sideStr, double lots, double reqPx, double fillPx, double sl, double tp, ulong ticket, uint retcode, const string note)
{
   bool exists = FileIsExist(g_auditCsvName);
   int fh = FileOpen(g_auditCsvName, FILE_READ | FILE_WRITE | FILE_CSV | FILE_ANSI, ',');
   if(fh == INVALID_HANDLE) return;
   FileSeek(fh, 0, SEEK_END);
   if(!exists)
   {
      FileWrite(fh, "server_time", "event", "symbol", "side", "lots", "req_px", "fill_px", "sl", "tp", "spread_pts", "ticket", "retcode", "equity", "note");
   }
   long sp = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   FileWrite(
      fh,
      TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS),
      evType, _Symbol, sideStr,
      DoubleToString(lots, 2),
      DoubleToString(reqPx, _Digits),
      DoubleToString(fillPx, _Digits),
      DoubleToString(sl, _Digits),
      DoubleToString(tp, _Digits),
      IntegerToString((int)sp),
      IntegerToString((long)ticket),
      IntegerToString((int)retcode),
      DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2),
      note
   );
   FileClose(fh);
}

//+------------------------------------------------------------------+
//| Wilder ATR(14) computed strictly on closed M5 bars [1..lookback] |
//+------------------------------------------------------------------+
double CalcWilderAtr14Closed()
{
   MqlRates rates[];
   ArraySetAsSeries(rates, false); // chronological: oldest -> newest
   int copied = CopyRates(_Symbol, PERIOD_M5, 1, 200, rates);
   if(copied < 20) return 0.0;

   double atr = 0.0;
   for(int i = 1; i < copied; i++)
   {
      double tr = MathMax(
         rates[i].high - rates[i].low,
         MathMax(MathAbs(rates[i].high - rates[i - 1].close), MathAbs(rates[i].low - rates[i - 1].close))
      );
      if(i == 1) atr = tr;
      else       atr = atr + (tr - atr) / 14.0;
   }
   return atr;
}

//+------------------------------------------------------------------+
//| Check existing open position managed by this EA                  |
//+------------------------------------------------------------------+
bool HasEaPosition(ulong &ticketOut, datetime &openTimeOut)
{
   ticketOut = 0;
   openTimeOut = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) == _Symbol &&
         (ulong)PositionGetInteger(POSITION_MAGIC) == InpMagicNumber)
      {
         ticketOut = tk;
         openTimeOut = (datetime)PositionGetInteger(POSITION_TIME);
         return true;
      }
   }
   return false;
}

//+------------------------------------------------------------------+
//| Compute UTC 07:00-08:00 opening box on closed M5 bars            |
//+------------------------------------------------------------------+
bool GetTodayOpeningBox(datetime sigBarUtc, double &boxHigh, double &boxLow, int &boxCount)
{
   int sigDay = (int)(sigBarUtc / 86400);
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int copied = CopyRates(_Symbol, PERIOD_M5, 1, 250, rates);
   if(copied < 12) return false;

   boxHigh = -DBL_MAX;
   boxLow  =  DBL_MAX;
   boxCount = 0;
   for(int i = 0; i < copied; i++)
   {
      datetime barUtc = rates[i].time - InpBrokerUtcOffsetHours * 3600;
      if((int)(barUtc / 86400) != sigDay) continue;
      int utcHour = (int)((barUtc % 86400) / 3600);
      if(utcHour == 7)
      {
         if(rates[i].high > boxHigh) boxHigh = rates[i].high;
         if(rates[i].low  < boxLow)  boxLow  = rates[i].low;
         boxCount++;
      }
   }
   return (boxCount >= 9 && boxHigh > boxLow);
}

//+------------------------------------------------------------------+
//| Dynamic 1% equity risk sizing via OrderCalcProfit                |
//+------------------------------------------------------------------+
double CalcOrderLots(ENUM_ORDER_TYPE orderType, double entryPx, double slPx, string &skipReason)
{
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double riskBudget = eq * (InpRiskPct / 100.0);
   double minLot  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double stepLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);

   double lossFor1Lot = 0.0;
   if(!OrderCalcProfit(orderType, _Symbol, 1.0, entryPx, slPx, lossFor1Lot))
   {
      skipReason = "OrderCalcProfit failed";
      return 0.0;
   }
   double slRiskPerLot = MathAbs(lossFor1Lot) + 6.0; // includes conservative $6/lot comm buffer
   if(slRiskPerLot <= 0.0)
   {
      skipReason = "Invalid slRiskPerLot";
      return 0.0;
   }

   double minLotRisk = minLot * slRiskPerLot;
   if(minLotRisk > riskBudget * InpMinLotTol + 1e-9)
   {
      skipReason = StringFormat("MinLotRisk %.2f > Budget %.2f", minLotRisk, riskBudget);
      return 0.0;
   }

   double rawLots = riskBudget / slRiskPerLot;
   double stepped = MathFloor(rawLots / stepLot + 1e-9) * stepLot;
   double lots    = MathMax(minLot, MathMin(InpMaxLot, NormalizeDouble(stepped, 2)));
   return lots;
}

//+------------------------------------------------------------------+
//| Expert initialization function                                   |
//+------------------------------------------------------------------+
int OnInit()
{
   if(_Period != PERIOD_M5)
   {
      Print("[INIT-WARN] Please attach BrentOpeningRR2_ProDemo to an M5 chart!");
   }
   g_trade.SetExpertMagicNumber(InpMagicNumber);
   g_trade.SetDeviationInPoints(InpDeviationPoints);
   g_gvLastSigKey = StringFormat("BRENT_OPENING_LASTSIG_%s_%I64u", _Symbol, InpMagicNumber);
   g_dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);

   LogSymbolSpecAudit(_Symbol);
   if(InpLogIndexSpecsOnInit)
   {
      LogSymbolSpecAudit("SPXUSD");
      LogSymbolSpecAudit("NASUSD");
   }
   WriteAuditCsv("INIT", "-", 0, 0, 0, 0, 0, 0, 0, "EA initialized on Pro Demo");
   return(INIT_SUCCEEDED);
}

//+------------------------------------------------------------------+
//| Expert tick function                                             |
//+------------------------------------------------------------------+
void OnTick()
{
   // 1. Track UTC+8 daily equity circuit breaker (-5%)
   datetime utcNow = TimeCurrent() - InpBrokerUtcOffsetHours * 3600;
   int twDayId = (int)((utcNow + 8 * 3600) / 86400);
   if(twDayId != g_lastTwDayId)
   {
      g_lastTwDayId = twDayId;
      g_dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);
      g_dailyHalted = false;
   }
   double eqNow = AccountInfoDouble(ACCOUNT_EQUITY);
   if(!g_dailyHalted && g_dayStartEquity > 0 && ((g_dayStartEquity - eqNow) / g_dayStartEquity) * 100.0 >= InpDailyLossPct)
   {
      g_dailyHalted = true;
      WriteAuditCsv("DAILY_HALT", "-", 0, 0, 0, 0, 0, 0, 0, "Daily loss circuit breaker triggered");
   }

   // 2. Only act once per newly opened M5 bar (strictly closed-bar causality)
   datetime curBarTime = iTime(_Symbol, PERIOD_M5, 0);
   if(curBarTime == 0 || curBarTime == g_lastBarTime) return;
   g_lastBarTime = curBarTime;

   // 3. Manage existing position: 4h (240m) max-hold exit (restart-safe)
   ulong posTicket = 0;
   datetime posOpenTime = 0;
   if(HasEaPosition(posTicket, posOpenTime))
   {
      if(InpMaxHoldMin > 0 && (TimeCurrent() - posOpenTime) >= InpMaxHoldMin * 60)
      {
         double closePx = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY)
                          ? SymbolInfoDouble(_Symbol, SYMBOL_BID)
                          : SymbolInfoDouble(_Symbol, SYMBOL_ASK);
         bool ok = g_trade.PositionClose(posTicket);
         WriteAuditCsv("TIME_EXIT", ok ? "CLOSED" : "FAIL", PositionGetDouble(POSITION_VOLUME), closePx, g_trade.ResultPrice(), 0, 0, posTicket, g_trade.ResultRetcode(), "240m maxHold exit");
      }
      return; // maxPerSym = 1
   }

   if(g_dailyHalted) return;

   // 4. Restart-safe idempotency: never re-enter on the same M5 bar after VPS/MT5 restart
   if(GlobalVariableCheck(g_gvLastSigKey) && (datetime)GlobalVariableGet(g_gvLastSigKey) == curBarTime)
   {
      return;
   }

   // 5. Evaluate closed signal bar (shift 1) & previous bar (shift 2)
   datetime sigBarTime = iTime(_Symbol, PERIOD_M5, 1);
   datetime sigBarUtc  = sigBarTime - InpBrokerUtcOffsetHours * 3600;
   int utcHour = (int)((sigBarUtc % 86400) / 3600);
   if(utcHour < 8 || utcHour >= 16) return;

   double boxHigh = 0, boxLow = 0;
   int boxCount = 0;
   if(!GetTodayOpeningBox(sigBarUtc, boxHigh, boxLow, boxCount)) return;

   double c  = iClose(_Symbol, PERIOD_M5, 1);
   double pc = iClose(_Symbol, PERIOD_M5, 2);
   int side = 0;
   if(pc <= boxHigh && c > boxHigh)      side =  1;
   else if(pc >= boxLow && c < boxLow)   side = -1;
   if(side == 0) return;

   double atr14 = CalcWilderAtr14Closed();
   if(atr14 <= 0.0) return;

   double entryPx = (side > 0) ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double stopDist = InpAtrSlMult * atr14;
   double minStopDist = (double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   if(stopDist < minStopDist)
   {
      WriteAuditCsv("SKIP_STOPLEVEL", side > 0 ? "BUY" : "SELL", 0, entryPx, 0, 0, 0, 0, 0, "stopDist < broker stops_level");
      GlobalVariableSet(g_gvLastSigKey, (double)curBarTime);
      return;
   }

   double sl = NormalizeDouble(entryPx - side * stopDist, _Digits);
   double tp = NormalizeDouble(entryPx + side * stopDist * InpRR, _Digits);
   ENUM_ORDER_TYPE oType = (side > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;

   string skipReason = "";
   double lots = CalcOrderLots(oType, entryPx, sl, skipReason);
   if(lots <= 0.0)
   {
      WriteAuditCsv("SKIP_RISK", side > 0 ? "BUY" : "SELL", 0, entryPx, 0, sl, tp, 0, 0, skipReason);
      GlobalVariableSet(g_gvLastSigKey, (double)curBarTime);
      return;
   }

   bool sent = (side > 0)
      ? g_trade.Buy(lots, _Symbol, entryPx, sl, tp, "BRUSD_opening_1to2")
      : g_trade.Sell(lots, _Symbol, entryPx, sl, tp, "BRUSD_opening_1to2");

   GlobalVariableSet(g_gvLastSigKey, (double)curBarTime);
   WriteAuditCsv(
      sent ? "ENTRY_OK" : "ENTRY_FAIL",
      side > 0 ? "BUY" : "SELL",
      lots, entryPx, g_trade.ResultPrice(), sl, tp,
      g_trade.ResultOrder(), g_trade.ResultRetcode(),
      g_trade.ResultRetcodeDescription()
   );
}
//+------------------------------------------------------------------+
