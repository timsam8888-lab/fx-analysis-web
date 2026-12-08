//+------------------------------------------------------------------+
//|                                       TwStructureH4_ProDemo.mq5  |
//|  Taiwan-Stock Structure Port (1A / 2A / 3A) for MT5 Pro Demo     |
//|  Strategies : Pullback Long (回後買上漲) + Bounce Short (彈後空下跌) |
//|  Exit       : Close-based MA5 (3A) + Structural SL L/H (1A)      |
//|  Regime Lock: First Pullback/Bounce per Trend Cycle (2A)         |
//|  ECC Audit  : Logs live spread, slippage, comm, swap & skips CSV |
//+------------------------------------------------------------------+
#property copyright "FX-Analysis ECC Pro Demo Verification"
#property version   "1.00"
#property strict

#include <Trade/Trade.mqh>

//--- Safety & Scope
input bool            InpAllowLiveAccount    = false;     // SAFETY: Keep false for Pro Demo forward test
input ENUM_TIMEFRAMES InpTimeframe           = PERIOD_H4; // Strategy Timeframe (H4 recommended)
input string          InpSymbols             = "XAUUSD,AUDJPY,CHFJPY,EURJPY,EURNZD,CADJPY,NZDJPY"; // Comma-separated symbols (empty = current chart)

//--- Strategy Rules (1A / 2A / 3A Parity with tw-structure-core.mjs)
input bool            InpEnablePullbackLong  = true;      // Enable 回後買上漲 (Pullback Long)
input bool            InpEnableBounceShort   = true;      // Enable 彈後空下跌 (Bounce Short)
input bool            InpFirstPullbackOnly   = true;      // 2A: First pullback/bounce per trend cycle only
input double          InpPullbackAtrMult     = 1.0;       // Min pullback/bounce depth (x ATR14)
input double          InpConfirmAtrMult      = 0.4;       // Min confirmation bar move (x ATR14)
input double          InpTrendVolMult        = 1.3;       // Min volume ratio vs previous bar
input int             InpMaxPivotAge         = 30;        // Max bars since last pivot
input int             InpExitMaPeriod        = 5;         // 3A: Close-based MA exit period (default MA5)
input int             InpHistoryBars         = 300;       // Causal history window per scan (>=120)

//--- Risk & Portfolio Governance (1A)
input double          InpRiskPct             = 2.0;       // Risk % per trade (1A default 2.0%)
input double          InpMaxTotalRiskPct     = 4.0;       // Portfolio max concurrent risk %
input int             InpMaxOpenPositions    = 2;         // Max concurrent open positions
input double          InpMaxLotCap           = 0.50;      // Hard max lot cap per trade
input double          InpDailyLossPct        = 5.0;       // Daily equity circuit breaker (%)
input double          InpMaxDrawdownPct      = 10.0;      // Total DD circuit breaker (% from peak)
input ulong           InpMagicNumber         = 20261208;  // Unique Magic Number
input int             InpDeviationPoints     = 30;        // Max slippage deviation (points)

CTrade g_trade;

struct PivotPoint
{
   bool   high;
   double value;
   int    k;
};

struct SymbolSlot
{
   string   sym;
   datetime lastBarTime;
   double   lastIntendedEntry;
   double   lastEntrySpreadPts;
   double   lastRiskBudgetUsd;
   string   lastPattern;
};

SymbolSlot g_slots[];
double     g_peakEquity      = 0.0;
double     g_dayStartEquity  = 0.0;
int        g_lastDayKey      = -1;
bool       g_dailyHalted     = false;
bool       g_ddHalted        = false;
string     g_auditCsv        = "tw_structure_h4_demo_audit.csv";

//+------------------------------------------------------------------+
//| CSV Audit Helper                                                 |
//+------------------------------------------------------------------+
void WriteAuditLine(const string line)
{
   int h = FileOpen(g_auditCsv, FILE_READ | FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_SHARE_READ | FILE_SHARE_WRITE);
   if(h == INVALID_HANDLE)
   {
      PrintFormat("[AUDIT-ERR] Cannot open %s (err=%d)", g_auditCsv, GetLastError());
      return;
   }
   if(FileSize(h) == 0)
      FileWriteString(h, "server_time,event,symbol,pattern,side,lots,intended_px,fill_px,sl_px,spread_pts,slip_pts,comm_usd,swap_usd,net_usd,risk_usd,r_mult,note\n");
   FileSeek(h, 0, SEEK_END);
   FileWriteString(h, line + "\n");
   FileClose(h);
}

void LogSymbolSpecs(const string sym)
{
   if(!SymbolSelect(sym, true))
   {
      PrintFormat("[SPEC] %s not found in MarketWatch", sym);
      return;
   }
   int    digits   = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   long   spread   = SymbolInfoInteger(sym, SYMBOL_SPREAD);
   long   stopLvl  = SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL);
   double swapL    = SymbolInfoDouble(sym, SYMBOL_SWAP_LONG);
   double swapS    = SymbolInfoDouble(sym, SYMBOL_SWAP_SHORT);
   double minLot   = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double contract = SymbolInfoDouble(sym, SYMBOL_TRADE_CONTRACT_SIZE);
   PrintFormat("[SPEC] %s | digits=%d spread=%dpt stopLvl=%dpt swapL=%.3f swapS=%.3f minLot=%.2f contract=%.1f",
               sym, digits, spread, stopLvl, swapL, swapS, minLot, contract);
}

//+------------------------------------------------------------------+
//| Helper: Wilder ATR(14) on chronological MqlRates (0 = oldest)    |
//+------------------------------------------------------------------+
void CalcWilderAtr(const MqlRates &rates[], int n, int period, double &atr[])
{
   ArrayResize(atr, n);
   ArrayInitialize(atr, 0.0);
   if(n <= period) return;
   double tr[];
   ArrayResize(tr, n);
   tr[0] = rates[0].high - rates[0].low;
   for(int i = 1; i < n; i++)
   {
      double pc = rates[i - 1].close;
      double a  = rates[i].high - rates[i].low;
      double b  = MathAbs(rates[i].high - pc);
      double c  = MathAbs(rates[i].low - pc);
      tr[i] = MathMax(a, MathMax(b, c));
   }
   double sum = 0.0;
   for(int i = 1; i <= period; i++) sum += tr[i];
   atr[period] = sum / period;
   for(int i = period + 1; i < n; i++)
      atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
}

void CalcSma(const MqlRates &rates[], int n, int period, double &sma[])
{
   ArrayResize(sma, n);
   ArrayInitialize(sma, 0.0);
   if(n < period) return;
   double sum = 0.0;
   for(int i = 0; i < n; i++)
   {
      sum += rates[i].close;
      if(i >= period) sum -= rates[i - period].close;
      if(i >= period - 1) sma[i] = sum / period;
   }
}

//+------------------------------------------------------------------+
//| Count EA open positions & check if symbol already has position   |
//+------------------------------------------------------------------+
int CountEaPositions(const string checkSym, bool &symHasPos, ulong &symTicket, ENUM_POSITION_TYPE &symPosType)
{
   int count = 0;
   symHasPos = false;
   symTicket = 0;
   symPosType = POSITION_TYPE_BUY;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if((ulong)PositionGetInteger(POSITION_MAGIC) != InpMagicNumber) continue;
      count++;
      if(PositionGetString(POSITION_SYMBOL) == checkSym)
      {
         symHasPos = true;
         symTicket = ticket;
         symPosType = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
      }
   }
   return count;
}

//+------------------------------------------------------------------+
//| Estimate current open portfolio risk % (from open SLs)           |
//+------------------------------------------------------------------+
double EstimateOpenRiskPct(double equity)
{
   if(equity <= 0.0) return 100.0;
   double totalRiskUsd = 0.0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if((ulong)PositionGetInteger(POSITION_MAGIC) != InpMagicNumber) continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      double lots = PositionGetDouble(POSITION_VOLUME);
      double openPx = PositionGetDouble(POSITION_PRICE_OPEN);
      double slPx = PositionGetDouble(POSITION_SL);
      ENUM_POSITION_TYPE ptype = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
      if(slPx <= 0.0)
      {
         totalRiskUsd += equity * (InpRiskPct / 100.0);
         continue;
      }
      double loss = 0.0;
      ENUM_ORDER_TYPE otype = (ptype == POSITION_TYPE_BUY) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
      if(OrderCalcProfit(otype, sym, lots, openPx, slPx, loss))
         totalRiskUsd += MathAbs(loss);
      else
         totalRiskUsd += equity * (InpRiskPct / 100.0);
   }
   return (totalRiskUsd / equity) * 100.0;
}

//+------------------------------------------------------------------+
//| Causal Signal Evaluator (runs over chronological completed bars) |
//| Returns: +1 pullback_long, -1 bounce_short, 0 none               |
//+------------------------------------------------------------------+
int EvaluateLastClosedBar(const MqlRates &rates[], int n, double &outSlPrice, double &outMaExit)
{
   outSlPrice = 0.0;
   outMaExit  = 0.0;
   if(n < 70) return 0;

   double atr[], ma5[], ma20[], ma60[];
   CalcWilderAtr(rates, n, 14, atr);
   CalcSma(rates, n, InpExitMaPeriod, ma5);
   CalcSma(rates, n, 20, ma20);
   CalcSma(rates, n, 60, ma60);

   outMaExit = ma5[n - 1];

   PivotPoint pts[];
   int ptCount = 0;

   bool   bullCycleUsed = false;
   double activeBullL   = 0.0;
   bool   bearCycleUsed = false;
   double activeBearH   = 0.0;

   int lastSignal = 0;
   double lastSl  = 0.0;

   for(int i = 0; i < n; i++)
   {
      // 1. Causal pivot confirmation at k = i - 2 (5 left, 2 right)
      if(i >= 7)
      {
         int k = i - 2;
         double maxH = -DBL_MAX;
         double minL =  DBL_MAX;
         for(int j = i - 7; j <= i; j++)
         {
            if(rates[j].high > maxH) maxH = rates[j].high;
            if(rates[j].low  < minL) minL = rates[j].low;
         }
         bool isHigh = (rates[k].high == maxH);
         bool isLow  = (rates[k].low  == minL);
         if(isHigh != isLow)
         {
            double val = isHigh ? rates[k].high : rates[k].low;
            if(ptCount == 0 || pts[ptCount - 1].high != isHigh)
            {
               if(ptCount < 4)
               {
                  ArrayResize(pts, ptCount + 1);
                  pts[ptCount].high  = isHigh;
                  pts[ptCount].value = val;
                  pts[ptCount].k     = k;
                  ptCount++;
               }
               else
               {
                  for(int s = 0; s < 3; s++) pts[s] = pts[s + 1];
                  pts[3].high  = isHigh;
                  pts[3].value = val;
                  pts[3].k     = k;
               }
            }
            else if(isHigh ? (val >= pts[ptCount - 1].value) : (val <= pts[ptCount - 1].value))
            {
               pts[ptCount - 1].value = val;
               pts[ptCount - 1].k     = k;
            }
         }
      }

      // 2. 2A Regime cycle reset
      double c = rates[i].close;
      if(bullCycleUsed && activeBullL > 0.0 && c < activeBullL)
      {
         bullCycleUsed = false;
         activeBullL   = 0.0;
      }
      if(bearCycleUsed && activeBearH > 0.0 && c > activeBearH)
      {
         bearCycleUsed = false;
         activeBearH   = 0.0;
      }

      if(ptCount == 4)
      {
         if(pts[3].high && pts[3].value > pts[1].value && pts[2].value > pts[0].value)
         {
            bearCycleUsed = false;
            activeBearH   = 0.0;
            if(bullCycleUsed && activeBullL > 0.0 && pts[2].value > activeBullL)
               activeBullL = pts[2].value;
         }
         else if(!pts[3].high && pts[3].value < pts[1].value && pts[2].value < pts[0].value)
         {
            bullCycleUsed = false;
            activeBullL   = 0.0;
            if(bearCycleUsed && activeBearH > 0.0 && pts[2].value < activeBearH)
               activeBearH = pts[2].value;
         }
      }

      // 3. Trend pullback/bounce signal check
      if(i < 60 || ptCount < 4 || atr[i] <= 0.0 || ma20[i] <= 0.0 || ma60[i] <= 0.0) continue;

      bool isLong = pts[3].high;
      int pivotAge = i - pts[3].k;
      if(pivotAge > InpMaxPivotAge || pivotAge < 2) continue;

      double curV  = (double)rates[i].tick_volume;
      double prevV = (double)rates[i - 1].tick_volume;
      bool volOk   = (prevV > 0.0) ? (curV / prevV >= InpTrendVolMult) : true;
      if(!volOk) continue;

      double H    = isLong ? pts[3].value : pts[2].value;
      double L    = isLong ? pts[2].value : pts[3].value;
      double o    = rates[i].open;
      double h    = rates[i].high;
      double l    = rates[i].low;
      double body = c - o;
      double pc   = rates[i - 1].close;
      double pc2  = rates[i - 2].close;

      if(isLong && InpEnablePullbackLong && (!InpFirstPullbackOnly || !bullCycleUsed))
      {
         bool isHHHL = (H > pts[1].value && L > pts[0].value);
         if(isHHHL && c > rates[i - 1].high && pc < H && pc <= pc2 && body > 0.0 &&
            (h - c) <= 1.2 * body && c > ma20[i] && ma20[i] > ma60[i])
         {
            bool brokeL = false;
            double minSwingL = DBL_MAX;
            for(int j = pts[3].k + 1; j <= i; j++)
            {
               if(rates[j].close < L) { brokeL = true; break; }
               if(rates[j].low < minSwingL) minSwingL = rates[j].low;
            }
            bool depthOk = (H - minSwingL) >= InpPullbackAtrMult * atr[i];
            bool moveOk  = (c - pc) >= InpConfirmAtrMult * atr[i];
            if(!brokeL && depthOk && moveOk && c > L)
            {
               bullCycleUsed = true;
               activeBullL   = L;
               if(i == n - 1) { lastSignal = 1; lastSl = L; }
            }
         }
      }
      else if(!isLong && InpEnableBounceShort && (!InpFirstPullbackOnly || !bearCycleUsed))
      {
         bool isLLLH = (L < pts[1].value && H < pts[0].value);
         if(isLLLH && c < rates[i - 1].low && pc > L && pc >= pc2 && body < 0.0 &&
            (c - l) <= 1.2 * (-body) && c < ma20[i] && ma20[i] < ma60[i])
         {
            bool brokeH = false;
            double maxSwingH = -DBL_MAX;
            for(int j = pts[3].k + 1; j <= i; j++)
            {
               if(rates[j].close > H) { brokeH = true; break; }
               if(rates[j].high > maxSwingH) maxSwingH = rates[j].high;
            }
            bool depthOk = (maxSwingH - L) >= InpPullbackAtrMult * atr[i];
            bool moveOk  = (pc - c) >= InpConfirmAtrMult * atr[i];
            if(!brokeH && depthOk && moveOk && c < H)
            {
               bearCycleUsed = true;
               activeBearH   = H;
               if(i == n - 1) { lastSignal = -1; lastSl = H; }
            }
         }
      }
   }

   outSlPrice = lastSl;
   return lastSignal;
}

//+------------------------------------------------------------------+
//| Process a single symbol on new bar open                          |
//+------------------------------------------------------------------+
void ProcessSymbol(int idx)
{
   string sym = g_slots[idx].sym;
   datetime barTime = iTime(sym, InpTimeframe, 0);
   if(barTime <= 0 || barTime == g_slots[idx].lastBarTime) return;
   g_slots[idx].lastBarTime = barTime;

   // Copy completed bars (shift=1 .. InpHistoryBars) in chronological order
   MqlRates rates[];
   int need = MathMax(120, InpHistoryBars);
   ArraySetAsSeries(rates, false);
   int copied = CopyRates(sym, InpTimeframe, 1, need, rates);
   if(copied < 70) return;

   double slPx = 0.0, maExit = 0.0;
   int sig = EvaluateLastClosedBar(rates, copied, slPx, maExit);

   bool symHasPos = false;
   ulong symTicket = 0;
   ENUM_POSITION_TYPE symPosType = POSITION_TYPE_BUY;
   int openCount = CountEaPositions(sym, symHasPos, symTicket, symPosType);

   // 1. 3A Close-based MA5 Exit on existing position
   if(symHasPos && maExit > 0.0)
   {
      double lastClose = rates[copied - 1].close;
      bool exitLong  = (symPosType == POSITION_TYPE_BUY  && lastClose < maExit);
      bool exitShort = (symPosType == POSITION_TYPE_SELL && lastClose > maExit);
      if(exitLong || exitShort)
      {
         if(g_trade.PositionClose(symTicket, InpDeviationPoints))
         {
            PrintFormat("[EXIT-MA5] %s closed ticket=%I64u lastClose=%.5f ma%d=%.5f",
                        sym, symTicket, lastClose, InpExitMaPeriod, maExit);
         }
         return;
      }
      return; // Already holding this symbol
   }

   // 2. Entry checks
   if(sig == 0 || g_dailyHalted || g_ddHalted) return;

   string patName = (sig > 0) ? "pullback_long" : "bounce_short";
   string sideStr = (sig > 0) ? "BUY" : "SELL";

   if(openCount >= InpMaxOpenPositions)
   {
      WriteAuditLine(StringFormat("%s,SKIP_MAXPOS,%s,%s,%s,0,0,0,%.5f,0,0,0,0,0,0,0,open=%d/%d",
                     TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, patName, sideStr, slPx, openCount, InpMaxOpenPositions));
      return;
   }

   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double usedRiskPct = EstimateOpenRiskPct(equity);
   double availRiskPct = MathMin(InpRiskPct, InpMaxTotalRiskPct - usedRiskPct);
   if(availRiskPct <= 0.05)
   {
      WriteAuditLine(StringFormat("%s,SKIP_RISKCAP,%s,%s,%s,0,0,0,%.5f,0,0,0,0,0,0,0,used=%.2f%%",
                     TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, patName, sideStr, slPx, usedRiskPct));
      return;
   }

   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   double point = SymbolInfoDouble(sym, SYMBOL_POINT);
   int    digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   long   stopLvl = SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL);
   double spreadPts = (double)SymbolInfoInteger(sym, SYMBOL_SPREAD);

   double entryPx = (sig > 0) ? ask : bid;
   double normSl  = NormalizeDouble(slPx, digits);
   double slDist  = (sig > 0) ? (entryPx - normSl) : (normSl - entryPx);
   double minStopDist = (stopLvl + 5) * point;

   if(slDist <= minStopDist)
   {
      WriteAuditLine(StringFormat("%s,SKIP_STOPLVL,%s,%s,%s,0,%.5f,0,%.5f,%.1f,0,0,0,0,0,0,slDist=%.5f<min=%.5f",
                     TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, patName, sideStr, entryPx, normSl, spreadPts, slDist, minStopDist));
      return;
   }

   // Calculate exact USD risk of 0.01 lot via MT5 native OrderCalcProfit
   double minLot = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double stepLot = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   if(minLot <= 0.0) minLot = 0.01;
   if(stepLot <= 0.0) stepLot = 0.01;

   double minLotLoss = 0.0;
   ENUM_ORDER_TYPE otype = (sig > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   if(!OrderCalcProfit(otype, sym, minLot, entryPx, normSl, minLotLoss) || minLotLoss >= 0.0)
   {
      PrintFormat("[ERR] OrderCalcProfit failed for %s", sym);
      return;
   }
   double minLotRiskUsd = MathAbs(minLotLoss);
   double riskBudgetUsd = equity * (availRiskPct / 100.0);

   if(minLotRiskUsd > riskBudgetUsd)
   {
      WriteAuditLine(StringFormat("%s,SKIP_MINLOT,%s,%s,%s,%.2f,%.5f,0,%.5f,%.1f,0,0,0,0,%.2f,0,minLotRisk=%.2f>budget=%.2f",
                     TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, patName, sideStr, minLot, entryPx, normSl, spreadPts, riskBudgetUsd, minLotRiskUsd, riskBudgetUsd));
      return;
   }

   double rawLots = minLot * (riskBudgetUsd / minLotRiskUsd);
   double lots = MathFloor(rawLots / stepLot) * stepLot;
   lots = MathMax(minLot, MathMin(InpMaxLotCap, NormalizeDouble(lots, 2)));

   g_slots[idx].lastIntendedEntry  = entryPx;
   g_slots[idx].lastEntrySpreadPts = spreadPts;
   g_slots[idx].lastRiskBudgetUsd  = minLotRiskUsd * (lots / minLot);
   g_slots[idx].lastPattern        = patName;

   string comment = StringFormat("TW_%s", (sig > 0) ? "PB" : "BS");
   bool ok = (sig > 0)
             ? g_trade.Buy(lots, sym, 0.0, normSl, 0.0, comment)
             : g_trade.Sell(lots, sym, 0.0, normSl, 0.0, comment);

   if(ok)
   {
      double fillPx = g_trade.ResultPrice();
      double slipPts = (sig > 0) ? ((fillPx - entryPx) / point) : ((entryPx - fillPx) / point);
      WriteAuditLine(StringFormat("%s,ENTRY,%s,%s,%s,%.2f,%.5f,%.5f,%.5f,%.1f,%.1f,0,0,0,%.2f,0,ret=%u",
                     TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, patName, sideStr, lots,
                     entryPx, fillPx, normSl, spreadPts, slipPts, g_slots[idx].lastRiskBudgetUsd, g_trade.ResultRetcode()));
   }
   else
   {
      WriteAuditLine(StringFormat("%s,ENTRY_FAIL,%s,%s,%s,%.2f,%.5f,0,%.5f,%.1f,0,0,0,0,%.2f,0,ret=%u",
                     TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, patName, sideStr, lots,
                     entryPx, normSl, spreadPts, g_slots[idx].lastRiskBudgetUsd, g_trade.ResultRetcode()));
   }
}

//+------------------------------------------------------------------+
//| Circuit Breakers                                                 |
//+------------------------------------------------------------------+
void UpdateCircuitBreakers()
{
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   if(eq > g_peakEquity) g_peakEquity = eq;

   MqlDateTime dt;
   TimeToStruct(TimeCurrent(), dt);
   int dayKey = dt.year * 1000 + dt.day_of_year;
   if(dayKey != g_lastDayKey)
   {
      g_lastDayKey = dayKey;
      g_dayStartEquity = eq;
      g_dailyHalted = false;
   }

   if(!g_dailyHalted && g_dayStartEquity > 0.0 && ((g_dayStartEquity - eq) / g_dayStartEquity) * 100.0 >= InpDailyLossPct)
   {
      g_dailyHalted = true;
      PrintFormat("[HALT] Daily loss circuit breaker triggered (%.2f%%)", ((g_dayStartEquity - eq) / g_dayStartEquity) * 100.0);
   }
   if(!g_ddHalted && g_peakEquity > 0.0 && ((g_peakEquity - eq) / g_peakEquity) * 100.0 >= InpMaxDrawdownPct)
   {
      g_ddHalted = true;
      PrintFormat("[HALT] Max DD circuit breaker triggered (%.2f%%)", ((g_peakEquity - eq) / g_peakEquity) * 100.0);
   }
}

//+------------------------------------------------------------------+
//| Log closed deals with real broker commission, swap & net profit  |
//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD || trans.deal == 0) return;
   if(!HistoryDealSelect(trans.deal)) return;
   if((ulong)HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagicNumber) return;

   ENUM_DEAL_ENTRY entryType = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
   if(entryType != DEAL_ENTRY_OUT && entryType != DEAL_ENTRY_INOUT) return;

   string sym    = HistoryDealGetString(trans.deal, DEAL_SYMBOL);
   double lots   = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
   double fillPx = HistoryDealGetDouble(trans.deal, DEAL_PRICE);
   double comm   = HistoryDealGetDouble(trans.deal, DEAL_COMMISSION);
   double swap   = HistoryDealGetDouble(trans.deal, DEAL_SWAP);
   double profit = HistoryDealGetDouble(trans.deal, DEAL_PROFIT);
   double net    = profit + comm + swap;
   ENUM_DEAL_REASON reason = (ENUM_DEAL_REASON)HistoryDealGetInteger(trans.deal, DEAL_REASON);

   double riskUsd = 0.0;
   string pat = "unknown";
   for(int i = 0; i < ArraySize(g_slots); i++)
   {
      if(g_slots[i].sym == sym)
      {
         riskUsd = g_slots[i].lastRiskBudgetUsd;
         pat = g_slots[i].lastPattern;
         break;
      }
   }
   double rMult = (riskUsd > 0.0) ? (net / riskUsd) : 0.0;
   string reasonStr = (reason == DEAL_REASON_SL) ? "SL" : ((reason == DEAL_REASON_EXPERT) ? "MA5_EXIT" : "OTHER");

   WriteAuditLine(StringFormat("%s,CLOSE,%s,%s,OUT,%.2f,0,%.5f,0,0,0,%.2f,%.2f,%.2f,%.2f,%.2f,reason=%s",
                  TimeToString(TimeCurrent(), TIME_DATE | TIME_SECONDS), sym, pat, lots, fillPx,
                  comm, swap, net, riskUsd, rMult, reasonStr));
}

//+------------------------------------------------------------------+
//| Expert initialization                                            |
//+------------------------------------------------------------------+
int OnInit()
{
   ENUM_ACCOUNT_TRADE_MODE mode = (ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE);
   if(mode == ACCOUNT_TRADE_MODE_REAL && !InpAllowLiveAccount)
   {
      Alert("[TwStructureH4_ProDemo] BLOCKED on REAL account! Keep InpAllowLiveAccount=false until Pro Demo ECC gates pass.");
      return INIT_FAILED;
   }

   g_trade.SetExpertMagicNumber(InpMagicNumber);
   g_trade.SetDeviationInPoints(InpDeviationPoints);
   g_peakEquity     = AccountInfoDouble(ACCOUNT_EQUITY);
   g_dayStartEquity = g_peakEquity;

   string list = InpSymbols;
   StringTrimLeft(list);
   StringTrimRight(list);
   if(StringLen(list) == 0) list = _Symbol;

   string parts[];
   int cnt = StringSplit(list, ',', parts);
   ArrayResize(g_slots, 0);
   for(int i = 0; i < cnt; i++)
   {
      string s = parts[i];
      StringTrimLeft(s);
      StringTrimRight(s);
      if(StringLen(s) == 0) continue;
      if(!SymbolSelect(s, true))
      {
         PrintFormat("[WARN] Symbol %s unavailable in MarketWatch — skipped", s);
         continue;
      }
      int n = ArraySize(g_slots);
      ArrayResize(g_slots, n + 1);
      g_slots[n].sym                = s;
      g_slots[n].lastBarTime        = iTime(s, InpTimeframe, 0);
      g_slots[n].lastIntendedEntry  = 0.0;
      g_slots[n].lastEntrySpreadPts = 0.0;
      g_slots[n].lastRiskBudgetUsd  = 0.0;
      g_slots[n].lastPattern        = "";
      LogSymbolSpecs(s);
   }

   if(ArraySize(g_slots) == 0)
   {
      Alert("[TwStructureH4_ProDemo] No valid symbols loaded!");
      return INIT_FAILED;
   }

   PrintFormat("[INIT] TwStructureH4_ProDemo ready | symbols=%d tf=%s risk=%.1f%% cap=%.1f%% maxPos=%d demoOnly=%s",
               ArraySize(g_slots), EnumToString(InpTimeframe), InpRiskPct, InpMaxTotalRiskPct,
               InpMaxOpenPositions, InpAllowLiveAccount ? "false" : "true");
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
//| Expert tick function                                             |
//+------------------------------------------------------------------+
void OnTick()
{
   UpdateCircuitBreakers();
   for(int i = 0; i < ArraySize(g_slots); i++)
      ProcessSymbol(i);
}
//+------------------------------------------------------------------+
