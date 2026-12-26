#import "AppInspector.h"
#import "AppInspectorURLProtocol.h"

#import <QuartzCore/CADisplayLink.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>
#import <sys/sysctl.h>

@implementation AppInspector {
  CADisplayLink *_displayLink;
  NSTimer *_emitTimer;
  NSInteger _frameCount;
  CFTimeInterval _windowStart;
  BOOL _windowSeeded;
  double _uiFps;
  BOOL _hasListeners;
  CADisplayLink *_frameWatchLink;
  NSMutableArray *_frameWatchResolvers;
}

RCT_EXPORT_MODULE(AppInspector)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

// Mirrors Android's constant; NSURLProtocol capture has no install step
// that can fail, so it is always available here.
- (NSDictionary *)constantsToExport {
  return @{@"networkCaptureAvailable" : @YES};
}

- (NSDictionary *)getConstants {
  return [self constantsToExport];
}

#ifdef RCT_NEW_ARCH_ENABLED
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeAppInspectorSpecJSI>(params);
}
#endif

- (NSArray<NSString *> *)supportedEvents {
  return @[ @"AppInspectorMetrics", @"AppInspectorNetwork" ];
}

- (void)startObserving {
  _hasListeners = YES;
}

- (void)stopObserving {
  _hasListeners = NO;
}

RCT_EXPORT_METHOD(startMonitoring : (double)intervalMs) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self stopInternal];
    self->_frameCount = 0;
    self->_uiFps = 0;
    self->_windowSeeded = NO;
    self->_displayLink =
        [CADisplayLink displayLinkWithTarget:self selector:@selector(onFrame:)];
    // UI FPS is only measured while the app is active. A link created while
    // it is not (launch into the background) is un-paused by "did become
    // active". RCTSharedApplication() is nil in an app extension.
    UIApplication *application = RCTSharedApplication();
    self->_displayLink.paused =
        application != nil &&
        application.applicationState != UIApplicationStateActive;
    [self->_displayLink addToRunLoop:[NSRunLoop mainRunLoop]
                             forMode:NSRunLoopCommonModes];
    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self
               selector:@selector(onAppInactive)
                   name:UIApplicationWillResignActiveNotification
                 object:nil];
    [center addObserver:self
               selector:@selector(onAppInactive)
                   name:UIApplicationDidEnterBackgroundNotification
                 object:nil];
    [center addObserver:self
               selector:@selector(onAppActive)
                   name:UIApplicationDidBecomeActiveNotification
                 object:nil];
    self->_emitTimer =
        [NSTimer scheduledTimerWithTimeInterval:(intervalMs / 1000.0)
                                         target:self
                                       selector:@selector(emit)
                                       userInfo:nil
                                        repeats:YES];
  });
}

RCT_EXPORT_METHOD(stopMonitoring) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self stopInternal];
  });
}

- (void)stopInternal {
  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  [center removeObserver:self
                    name:UIApplicationWillResignActiveNotification
                  object:nil];
  [center removeObserver:self
                    name:UIApplicationDidEnterBackgroundNotification
                  object:nil];
  [center removeObserver:self
                    name:UIApplicationDidBecomeActiveNotification
                  object:nil];
  [_displayLink invalidate];
  _displayLink = nil;
  [_emitTimer invalidate];
  _emitTimer = nil;
}

- (void)onAppInactive {
  _displayLink.paused = YES;
}

// The window restarts from the first frame after the app is back, so the
// time away is never divided into a few frames.
- (void)onAppActive {
  _windowSeeded = NO;
  _displayLink.paused = NO;
}

- (void)onFrame:(CADisplayLink *)link {
  if (!_windowSeeded) {
    _windowSeeded = YES;
    _windowStart = link.timestamp;
    _frameCount = 0;
    return;
  }
  _frameCount += 1;
  CFTimeInterval elapsed = link.timestamp - _windowStart;
  if (elapsed >= 1.0) {
    _uiFps = _frameCount / elapsed;
    _frameCount = 0;
    _windowStart = link.timestamp;
  }
}

- (void)emit {
  if (!_hasListeners) {
    return;
  }
  [self sendEventWithName:@"AppInspectorMetrics"
                     body:@{
                       @"uiFps" : @(round(_uiFps)),
                       @"usedMemoryMb" : @([self usedMemoryMb]),
                       @"cpuPercent" : @([self cpuPercent]),
                     }];
}

// Sum the per-thread CPU usage of this process (percentage of one core; can
// exceed 100% across multiple busy threads).
- (double)cpuPercent {
  thread_act_array_t threads;
  mach_msg_type_number_t threadCount = 0;
  if (task_threads(mach_task_self(), &threads, &threadCount) != KERN_SUCCESS) {
    return 0;
  }
  double total = 0;
  for (mach_msg_type_number_t i = 0; i < threadCount; i++) {
    thread_basic_info_data_t info;
    mach_msg_type_number_t infoCount = THREAD_BASIC_INFO_COUNT;
    if (thread_info(threads[i], THREAD_BASIC_INFO, (thread_info_t)&info,
                    &infoCount) == KERN_SUCCESS &&
        !(info.flags & TH_FLAGS_IDLE)) {
      total += info.cpu_usage / (double)TH_USAGE_SCALE * 100.0;
    }
  }
  vm_deallocate(mach_task_self(), (vm_offset_t)threads,
                threadCount * sizeof(thread_act_t));
  return round(total * 10.0) / 10.0;
}

- (double)usedMemoryMb {
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  kern_return_t kr = task_info(mach_task_self(), TASK_VM_INFO,
                               (task_info_t)&info, &count);
  if (kr != KERN_SUCCESS) {
    return 0;
  }
  double mb = (double)info.phys_footprint / (1024.0 * 1024.0);
  return round(mb * 10.0) / 10.0;
}

static const NSTimeInterval kWatchFrameTimeoutSec = 3.0;

// Presentation time (ms, CACurrentMediaTime clock — same clock as RN touch
// timestamps) of the next frame; -1 when none is presented in time (e.g. the
// app got backgrounded and the display link paused).
RCT_EXPORT_METHOD(watchNextFrame : (RCTPromiseResolveBlock)resolve
                  reject : (RCTPromiseRejectBlock)reject) {
  RCTPromiseResolveBlock resolver = [resolve copy];
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self->_frameWatchResolvers) {
      self->_frameWatchResolvers = [NSMutableArray new];
    }
    [self->_frameWatchResolvers addObject:resolver];
    if (!self->_frameWatchLink) {
      self->_frameWatchLink =
          [CADisplayLink displayLinkWithTarget:self
                                      selector:@selector(onWatchedFrame:)];
      [self->_frameWatchLink addToRunLoop:[NSRunLoop mainRunLoop]
                                  forMode:NSRunLoopCommonModes];
    }
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW,
                      (int64_t)(kWatchFrameTimeoutSec * NSEC_PER_SEC)),
        dispatch_get_main_queue(), ^{
          if (![self->_frameWatchResolvers containsObject:resolver]) {
            return;
          }
          [self->_frameWatchResolvers removeObject:resolver];
          if (self->_frameWatchResolvers.count == 0) {
            [self->_frameWatchLink invalidate];
            self->_frameWatchLink = nil;
          }
          resolver(@(-1.0));
        });
  });
}

- (void)onWatchedFrame:(CADisplayLink *)link {
  double presentedMs = link.targetTimestamp * 1000.0;
  NSArray *pending = [_frameWatchResolvers copy];
  [_frameWatchResolvers removeAllObjects];
  [_frameWatchLink invalidate];
  _frameWatchLink = nil;
  for (RCTPromiseResolveBlock resolve in pending) {
    resolve(@(presentedMs));
  }
}

RCT_EXPORT_METHOD(startNetworkCapture : (BOOL)captureBodies
                  maxBodyBytes : (double)maxBodyBytes
                  captureHeaders : (BOOL)captureHeaders) {
  [NSURLProtocol registerClass:[AppInspectorURLProtocol class]];
  [AppInspectorURLProtocol setCaptureBodies:captureBodies];
  [AppInspectorURLProtocol setCaptureHeaders:captureHeaders];
  [AppInspectorURLProtocol setMaxBodyBytes:(NSUInteger)MAX(0, maxBodyBytes)];
  [AppInspectorURLProtocol setEnabled:YES];
  __weak AppInspector *weakSelf = self;
  [AppInspectorURLProtocol setEventHandler:^(NSDictionary *entry) {
    AppInspector *strongSelf = weakSelf;
    if (strongSelf && strongSelf->_hasListeners) {
      [strongSelf sendEventWithName:@"AppInspectorNetwork" body:entry];
    }
  }];
}

RCT_EXPORT_METHOD(stopNetworkCapture) {
  [AppInspectorURLProtocol setEnabled:NO];
  [AppInspectorURLProtocol setEventHandler:nil];
  [NSURLProtocol unregisterClass:[AppInspectorURLProtocol class]];
}

// Safe-area insets of the key window, in points. The panel pads itself with
// these instead of React Native's deprecated SafeAreaView.
RCT_EXPORT_METHOD(getWindowInsets : (RCTPromiseResolveBlock)resolve
                  reject : (RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindow *window = RCTKeyWindow();
    UIEdgeInsets insets = window ? window.safeAreaInsets : UIEdgeInsetsZero;
    resolve(@{
      @"top" : @(insets.top),
      @"right" : @(insets.right),
      @"bottom" : @(insets.bottom),
      @"left" : @(insets.left),
    });
  });
}

RCT_EXPORT_METHOD(getProcessStartTime : (RCTPromiseResolveBlock)resolve
                  reject : (RCTPromiseRejectBlock)reject) {
  struct kinfo_proc proc;
  size_t length = sizeof(proc);
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()};
  if (sysctl(mib, 4, &proc, &length, NULL, 0) == 0) {
    struct timeval start = proc.kp_proc.p_starttime;
    double epochMs = start.tv_sec * 1000.0 + start.tv_usec / 1000.0;
    resolve(@(epochMs));
  } else {
    resolve(@(0));
  }
}

@end
