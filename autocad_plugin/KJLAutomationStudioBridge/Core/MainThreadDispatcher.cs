using System;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using AcadApp = Autodesk.AutoCAD.ApplicationServices.Application;

namespace KJL.AutomationStudio.Bridge.Core
{
    /// <summary>
    /// Execute toute operation AutoCAD .NET strictement sur le thread principal d'AutoCAD.
    /// Combine Application.Idle + SynchronizationContext + PostMessage(WM_NULL) pour reveiller
    /// la boucle de messages meme lorsqu'AutoCAD est en arriere-plan ou reduit.
    /// Compatible .NET Framework 4.5 (AutoCAD 2015) jusqu'a .NET 10.0 (AutoCAD 2027).
    /// </summary>
    public sealed class MainThreadDispatcher : IBridgeDispatcher
    {
        private const uint WM_NULL = 0x0000;

        [DllImport("user32.dll", SetLastError = false)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        private sealed class WorkItem
        {
            public Func<object> Action;
            public TaskCompletionSource<object> Tcs;
            public CancellationToken Token;
        }

        private readonly ConcurrentQueue<WorkItem> _queue = new ConcurrentQueue<WorkItem>();
        private readonly SynchronizationContext _syncContext;
        private readonly int _mainThreadId;
        private IntPtr _mainWindowHandle = IntPtr.Zero;
        private int _attached;
        private int _draining;

        public MainThreadDispatcher(SynchronizationContext syncContext)
        {
            _syncContext = syncContext;
            _mainThreadId = Thread.CurrentThread.ManagedThreadId;
        }

        public int PendingCount { get { return _queue.Count; } }
        public int MainThreadId { get { return _mainThreadId; } }
        public bool IsOnMainThread { get { return Thread.CurrentThread.ManagedThreadId == _mainThreadId; } }

        public void Attach()
        {
            if (Interlocked.Exchange(ref _attached, 1) == 0)
            {
                try { _mainWindowHandle = AcadApp.MainWindow.Handle; } catch { _mainWindowHandle = IntPtr.Zero; }
                AcadApp.Idle += OnApplicationIdle;
            }
        }

        public void Detach()
        {
            if (Interlocked.Exchange(ref _attached, 0) == 1)
            {
                AcadApp.Idle -= OnApplicationIdle;
                WorkItem item;
                while (_queue.TryDequeue(out item))
                {
                    item.Tcs.TrySetCanceled();
                }
            }
        }

        public Task<T> InvokeAsync<T>(Func<T> action, int timeoutMs)
        {
            if (action == null) throw new ArgumentNullException("action");

            if (Thread.CurrentThread.ManagedThreadId == _mainThreadId)
            {
                try
                {
                    return Task.FromResult(action());
                }
                catch (Exception ex)
                {
                    var failed = CreateTcs<T>();
                    failed.TrySetException(ex);
                    return failed.Task;
                }
            }

            var cts = new CancellationTokenSource(timeoutMs > 0 ? timeoutMs : 15000);
            var tcs = CreateTcs<object>();
            var item = new WorkItem
            {
                Action = () => (object)action(),
                Tcs = tcs,
                Token = cts.Token
            };

            cts.Token.Register(() =>
            {
                tcs.TrySetException(new TimeoutException(
                    "AutoCAD n'a pas repondu sur le thread principal dans le delai imparti (" + timeoutMs + " ms). Verifiez qu'aucune boite modale ou commande interactive n'est bloquee."));
            });

            _queue.Enqueue(item);
            NudgeMainThread();

            return tcs.Task.ContinueWith(t =>
            {
                cts.Dispose();
                if (t.IsFaulted) throw t.Exception.GetBaseException();
                if (t.IsCanceled) throw new OperationCanceledException();
                return (T)t.Result;
            }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default);
        }

        private void NudgeMainThread()
        {
            try
            {
                if (_syncContext != null)
                {
                    _syncContext.Post(_ => DrainQueue(), null);
                }
            }
            catch { }

            try
            {
                IntPtr hwnd = _mainWindowHandle;
                if (hwnd != IntPtr.Zero)
                {
                    PostMessage(hwnd, WM_NULL, IntPtr.Zero, IntPtr.Zero);
                }
            }
            catch { }
        }

        private void OnApplicationIdle(object sender, EventArgs e)
        {
            if (_mainWindowHandle == IntPtr.Zero)
            {
                try { _mainWindowHandle = AcadApp.MainWindow.Handle; } catch { }
            }
            DrainQueue();
        }

        private void DrainQueue()
        {
            if (Interlocked.CompareExchange(ref _draining, 1, 0) != 0) return;
            try
            {
                // Traite un lot borne par tick Idle afin de garder l'UI AutoCAD reactive.
                int processed = 0;
                WorkItem item;
                while (processed < 8 && _queue.TryDequeue(out item))
                {
                    processed++;
                    if (item.Token.IsCancellationRequested) continue;
                    try
                    {
                        object result = item.Action();
                        item.Tcs.TrySetResult(result);
                    }
                    catch (Exception ex)
                    {
                        item.Tcs.TrySetException(ex);
                    }
                }
            }
            finally
            {
                Interlocked.Exchange(ref _draining, 0);
            }
        }

        private static TaskCompletionSource<T> CreateTcs<T>()
        {
#if LEGACY_NET45
            // RunContinuationsAsynchronously n'existe qu'a partir de .NET Framework 4.6.
            return new TaskCompletionSource<T>();
#else
            return new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
#endif
        }
    }
}
