// Private read-only filesystem binding (Node-API v8, macOS and Linux).
//
//   openRoot(absolutePath)      -> Promise<fd>       directory, walked from / without links
//   openAt(dirFd, name, kind)   -> Promise<fd>       "file" or "directory" directly below dirFd
//   listAt(dirFd, max)          -> Promise<entries>  at most max + 1 entries of dirFd itself
//
// Every failure rejects with an Error whose code is an errno name and whose message contains no
// path, name or descriptor. Returned descriptors belong to the caller. Filesystem calls run on the
// libuv thread pool against a duplicate taken before the call returns, so a caller that closes or
// reuses its descriptor number cannot redirect work that is already queued.

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <node_api.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <memory>
#include <new>
#include <string>
#include <utility>
#include <vector>

namespace {

constexpr int kInterfaceVersion = 1;
constexpr int kMaxEntries = 5000;
constexpr size_t kMaxPathUnits = 4096;
constexpr size_t kMaxNameUnits = 1024;
constexpr size_t kMaxKindUnits = 16;
constexpr int kMaxInterrupts = 100;

// Ancestors need only search permission, as in ordinary path resolution.
#if defined(O_PATH)
constexpr int kTraverseFlags = O_PATH;
#elif defined(O_SEARCH)
constexpr int kTraverseFlags = O_SEARCH;
#else
constexpr int kTraverseFlags = O_RDONLY;
#endif
constexpr int kDirectoryFlags = O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC;
// O_NONBLOCK covers an object that is replaced by a FIFO or device after the type check.
constexpr int kFileFlags = O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK | O_NOCTTY;

class Fd {
 public:
  Fd() = default;
  explicit Fd(int value) : value_(value) {}
  Fd(const Fd&) = delete;
  Fd& operator=(const Fd&) = delete;
  Fd(Fd&& other) noexcept : value_(other.release()) {}
  Fd& operator=(Fd&& other) noexcept {
    if (this != &other) reset(other.release());
    return *this;
  }
  ~Fd() { reset(); }

  int get() const { return value_; }
  bool valid() const { return value_ >= 0; }
  int release() { return std::exchange(value_, -1); }
  // close is never retried: after EINTR the number may already belong to another thread.
  void reset(int value = -1) {
    if (value_ >= 0) close(value_);
    value_ = value;
  }

 private:
  int value_ = -1;
};

struct DirCloser {
  void operator()(DIR* directory) const { closedir(directory); }
};

template <typename Call>
int RetryInterrupted(Call call) {
  int result = call();
  for (int attempt = 0; result < 0 && errno == EINTR && attempt < kMaxInterrupts; attempt++)
    result = call();
  return result;
}

const char* CodeName(int error) {
  // ENOTSUP and EOPNOTSUPP are equal on Linux and differ on macOS.
  if (error == ENOTSUP || error == EOPNOTSUPP) return "ENOTSUP";
  switch (error) {
#define CASE(name) \
  case name:       \
    return #name;
    CASE(EACCES)
    CASE(EAGAIN)
    CASE(EBADF)
    CASE(EBUSY)
    CASE(ECANCELED)
    CASE(EILSEQ)
    CASE(EINTR)
    CASE(EINVAL)
    CASE(EISDIR)
    CASE(ELOOP)
    CASE(EMFILE)
    CASE(EMLINK)
    CASE(ENAMETOOLONG)
    CASE(ENFILE)
    CASE(ENODEV)
    CASE(ENOENT)
    CASE(ENOMEM)
    CASE(ENOTDIR)
    CASE(ENXIO)
    CASE(EOVERFLOW)
    CASE(EPERM)
    CASE(ESTALE)
    CASE(ETIMEDOUT)
#undef CASE
    default:
      return "EIO";
  }
}

enum class Access { kTraverse, kDirectory, kFile };

// A file must have exactly one name. Another name could lie outside the root, so the origin of a
// file with several links is not provable. Directory link counts depend on the filesystem.
int CheckObject(const struct stat& status, Access access) {
  const mode_t mode = status.st_mode;
  if (S_ISLNK(mode)) return ELOOP;
  if (access != Access::kFile) return S_ISDIR(mode) ? 0 : ENOTDIR;
  if (S_ISDIR(mode)) return EISDIR;
  if (!S_ISREG(mode)) return ENOTSUP;
  if (status.st_nlink == 0) return ESTALE;
  return status.st_nlink == 1 ? 0 : EMLINK;
}

// Opens one child of an open directory. The check before the open keeps special files unopened;
// the check on the opened descriptor is the authoritative one.
int OpenChild(int parent, const char* name, Access access, Fd* out) {
  struct stat status;
  if (RetryInterrupted([&] { return fstatat(parent, name, &status, AT_SYMLINK_NOFOLLOW); }) < 0)
    return errno;
  if (int error = CheckObject(status, access)) return error;

  int flags = kFileFlags;
  if (access == Access::kTraverse) flags = kTraverseFlags | kDirectoryFlags;
  if (access == Access::kDirectory) flags = O_RDONLY | kDirectoryFlags;
  Fd child(RetryInterrupted([&] { return openat(parent, name, flags); }));
  if (!child.valid()) return errno;
  if (RetryInterrupted([&] { return fstat(child.get(), &status); }) < 0) return errno;
  if (int error = CheckObject(status, access)) return error;

  if (access == Access::kFile) {
    const int current = fcntl(child.get(), F_GETFL);
    if (current < 0 || fcntl(child.get(), F_SETFL, current & ~O_NONBLOCK) < 0) return errno;
  }
  *out = std::move(child);
  return 0;
}

struct Entry {
  std::string name;
  const char* type;
};

int EntryType(int directory, const dirent& entry, const char** type) {
  switch (entry.d_type) {
    case DT_REG:
      *type = "file";
      return 0;
    case DT_DIR:
      *type = "directory";
      return 0;
    case DT_LNK:
      *type = "symlink";
      return 0;
    case DT_UNKNOWN:
      break;
    default:
      *type = "other";
      return 0;
  }
  struct stat status;
  if (RetryInterrupted([&] {
        return fstatat(directory, entry.d_name, &status, AT_SYMLINK_NOFOLLOW);
      }) < 0)
    // The entry vanished during the scan. ENOENT would claim that the directory is missing.
    return errno == ENOENT ? ESTALE : errno;
  *type = S_ISREG(status.st_mode)   ? "file"
          : S_ISDIR(status.st_mode) ? "directory"
          : S_ISLNK(status.st_mode) ? "symlink"
                                    : "other";
  return 0;
}

int ListDirectory(int directory, size_t limit, std::vector<Entry>* entries) {
  struct stat expected;
  struct stat actual;
  if (RetryInterrupted([&] { return fstat(directory, &expected); }) < 0) return errno;
  if (!S_ISDIR(expected.st_mode)) return ENOTDIR;
  // A duplicate shares its read position with the caller. Opening "." relative to the verified
  // object gives an independent position without consulting any path.
  Fd scan(RetryInterrupted([&] { return openat(directory, ".", O_RDONLY | kDirectoryFlags); }));
  if (!scan.valid()) return errno;
  if (RetryInterrupted([&] { return fstat(scan.get(), &actual); }) < 0) return errno;
  if (actual.st_dev != expected.st_dev || actual.st_ino != expected.st_ino) return ESTALE;

  std::unique_ptr<DIR, DirCloser> stream(fdopendir(scan.get()));
  if (!stream) return errno;
  scan.release();
  bool any = false;
  while (entries->size() < limit) {
    errno = 0;
    const dirent* entry = readdir(stream.get());
    // Any error, including an interruption, discards the scan. A partial result is not returned.
    // A removed directory ends without an error on macOS and glibc, but lacks even ".".
    if (!entry) return errno || any ? errno : ESTALE;
    any = true;
    std::string name(entry->d_name);
    if (name == "." || name == "..") continue;
    const char* type = nullptr;
    if (int error = EntryType(dirfd(stream.get()), *entry, &type)) return error;
    entries->push_back({std::move(name), type});
  }
  return 0;
}

enum class Operation { kOpenRoot, kOpenAt, kListAt };

struct Work {
  Operation operation;
  napi_deferred deferred = nullptr;
  napi_async_work handle = nullptr;
  Fd directory;
  std::vector<std::string> names;
  Access access = Access::kDirectory;
  size_t limit = 0;
  int error = 0;
  Fd result;
  std::vector<Entry> entries;
};

int Perform(Work* work) {
  switch (work->operation) {
    case Operation::kOpenAt:
      return OpenChild(work->directory.get(), work->names[0].c_str(), work->access, &work->result);
    case Operation::kListAt:
      return ListDirectory(work->directory.get(), work->limit, &work->entries);
    case Operation::kOpenRoot:
      break;
  }
  const int flags = (work->names.empty() ? O_RDONLY : kTraverseFlags) | kDirectoryFlags;
  Fd current(RetryInterrupted([&] { return open("/", flags); }));
  if (!current.valid()) return errno;
  for (size_t index = 0; index < work->names.size(); index++) {
    const bool last = index + 1 == work->names.size();
    Fd next;
    if (int error = OpenChild(current.get(), work->names[index].c_str(),
                              last ? Access::kDirectory : Access::kTraverse, &next))
      return error;
    current = std::move(next);
  }
  work->result = std::move(current);
  return 0;
}

void Execute(napi_env, void* data) {
  Work* work = static_cast<Work*>(data);
  try {
    work->error = Perform(work);
  } catch (const std::bad_alloc&) {
    work->error = ENOMEM;
  } catch (...) {
    work->error = EIO;
  }
}

void Reject(napi_env env, napi_deferred deferred, int error) {
  bool pending = false;
  napi_value discarded;
  if (napi_is_exception_pending(env, &pending) == napi_ok && pending)
    napi_get_and_clear_last_exception(env, &discarded);
  const std::string name = CodeName(error);
  const std::string text = name + ": filesystem operation failed";
  napi_value code;
  napi_value message;
  napi_value failure;
  if (napi_create_string_utf8(env, name.c_str(), name.size(), &code) == napi_ok &&
      napi_create_string_utf8(env, text.c_str(), text.size(), &message) == napi_ok &&
      napi_create_error(env, code, message, &failure) == napi_ok)
    napi_reject_deferred(env, deferred, failure);
}

// Node-API replaces malformed UTF-8 (possible on Linux). Such a name could alias another entry, so
// a name that does not survive the round trip fails the listing.
int CreateName(napi_env env, const std::string& name, napi_value* out) {
  std::string copy(name.size() * 3 + 1, '\0');
  size_t length = 0;
  if (napi_create_string_utf8(env, name.c_str(), name.size(), out) != napi_ok ||
      napi_get_value_string_utf8(env, *out, &copy[0], copy.size(), &length) != napi_ok)
    return EIO;
  copy.resize(length);
  return copy == name ? 0 : EILSEQ;
}

int CreateEntries(napi_env env, const std::vector<Entry>& entries, napi_value* out) {
  if (napi_create_array_with_length(env, entries.size(), out) != napi_ok) return EIO;
  for (size_t index = 0; index < entries.size(); index++) {
    napi_value entry;
    napi_value name;
    napi_value type;
    if (int error = CreateName(env, entries[index].name, &name)) return error;
    if (napi_create_object(env, &entry) != napi_ok ||
        napi_create_string_utf8(env, entries[index].type, NAPI_AUTO_LENGTH, &type) != napi_ok ||
        napi_set_named_property(env, entry, "name", name) != napi_ok ||
        napi_set_named_property(env, entry, "type", type) != napi_ok ||
        napi_set_element(env, *out, static_cast<uint32_t>(index), entry) != napi_ok)
      return EIO;
  }
  return 0;
}

// Work owns the descriptors, so every return path closes whatever was not handed to the caller.
void Complete(napi_env env, napi_status status, void* data) {
  std::unique_ptr<Work> work(static_cast<Work*>(data));
  napi_delete_async_work(env, work->handle);
  int error = status == napi_ok ? work->error : ECANCELED;
  napi_value value = nullptr;
  try {
    if (!error && work->operation == Operation::kListAt)
      error = CreateEntries(env, work->entries, &value);
    else if (!error && napi_create_int32(env, work->result.get(), &value) != napi_ok)
      error = EIO;
    if (error)
      Reject(env, work->deferred, error);
    else if (napi_resolve_deferred(env, work->deferred, value) == napi_ok)
      work->result.release();
  } catch (...) {
    // Only allocation can throw here. The descriptor closes and the process stays intact.
    napi_throw_error(env, "ENOMEM", "ENOMEM: filesystem operation failed");
  }
}

int ReadString(napi_env env, napi_value value, size_t maximum, std::string* out) {
  napi_valuetype type;
  size_t units = 0;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_string ||
      napi_get_value_string_utf16(env, value, nullptr, 0, &units) != napi_ok)
    return EINVAL;
  if (units > maximum) return ENAMETOOLONG;
  std::u16string text(units + 1, u'\0');
  if (napi_get_value_string_utf16(env, value, &text[0], text.size(), &units) != napi_ok)
    return EINVAL;
  for (size_t index = 0; index < units; index++) {
    const char16_t unit = text[index];
    if (unit == 0) return EINVAL;
    // An unpaired surrogate would silently become a different name in UTF-8.
    if (unit >= 0xD800 && unit <= 0xDFFF) {
      const char16_t next = text[index + 1];
      if (unit > 0xDBFF || next < 0xDC00 || next > 0xDFFF) return EINVAL;
      index++;
    }
  }
  out->assign(units * 3 + 1, '\0');
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, &(*out)[0], out->size(), &length) != napi_ok)
    return EINVAL;
  out->resize(length);
  return 0;
}

bool ReadInteger(napi_env env, napi_value value, int maximum, int* out) {
  napi_valuetype type;
  double number = 0;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_number ||
      napi_get_value_double(env, value, &number) != napi_ok)
    return false;
  if (!(number >= 0 && number <= maximum) || std::trunc(number) != number) return false;
  *out = static_cast<int>(number);
  return true;
}

bool ValidName(const std::string& name) {
  return !name.empty() && name != "." && name != ".." && name.find('/') == std::string::npos;
}

int ReadRoot(napi_env env, napi_value value, std::vector<std::string>* names) {
  std::string path;
  if (int error = ReadString(env, value, kMaxPathUnits, &path)) return error;
  if (path.empty() || path[0] != '/') return EINVAL;
  if (path.size() == 1) return 0;
  for (size_t start = 1; start <= path.size();) {
    const size_t end = std::min(path.find('/', start), path.size());
    std::string name = path.substr(start, end - start);
    if (!ValidName(name)) return EINVAL;
    names->push_back(std::move(name));
    start = end + 1;
  }
  return 0;
}

int ReadArguments(napi_env env, const napi_value* arguments, Work* work) {
  if (work->operation == Operation::kOpenRoot) return ReadRoot(env, arguments[0], &work->names);

  int descriptor = -1;
  if (!ReadInteger(env, arguments[0], INT32_MAX, &descriptor)) return EINVAL;
  if (work->operation == Operation::kListAt) {
    int maximum = 0;
    if (!ReadInteger(env, arguments[1], kMaxEntries, &maximum)) return EINVAL;
    work->limit = static_cast<size_t>(maximum) + 1;
  } else {
    std::string name;
    std::string kind;
    if (int error = ReadString(env, arguments[1], kMaxNameUnits, &name)) return error;
    if (!ValidName(name) || ReadString(env, arguments[2], kMaxKindUnits, &kind)) return EINVAL;
    if (kind != "file" && kind != "directory") return EINVAL;
    work->access = kind == "file" ? Access::kFile : Access::kDirectory;
    work->names.push_back(std::move(name));
  }
  work->directory.reset(
      RetryInterrupted([&] { return fcntl(descriptor, F_DUPFD_CLOEXEC, 0); }));
  return work->directory.valid() ? 0 : errno;
}

int Queue(napi_env env, std::unique_ptr<Work>* work) {
  napi_value name;
  Work* raw = work->get();
  if (napi_create_string_utf8(env, "therss-fsat", NAPI_AUTO_LENGTH, &name) != napi_ok ||
      napi_create_async_work(env, nullptr, name, Execute, Complete, raw, &raw->handle) != napi_ok)
    return EIO;
  if (napi_queue_async_work(env, raw->handle) != napi_ok) {
    napi_delete_async_work(env, raw->handle);
    return EIO;
  }
  work->release();
  return 0;
}

template <Operation operation>
napi_value Start(napi_env env, napi_callback_info info) {
  napi_value arguments[3];
  size_t count = 3;
  napi_deferred deferred;
  napi_value promise;
  if (napi_get_cb_info(env, info, &count, arguments, nullptr, nullptr) != napi_ok ||
      napi_create_promise(env, &deferred, &promise) != napi_ok)
    return nullptr;
  try {
    int error = 0;
    try {
      auto work = std::make_unique<Work>();
      work->operation = operation;
      work->deferred = deferred;
      error = ReadArguments(env, arguments, work.get());
      if (!error) error = Queue(env, &work);
    } catch (const std::bad_alloc&) {
      error = ENOMEM;
    }
    if (error) Reject(env, deferred, error);
  } catch (...) {
    napi_throw_error(env, "ENOMEM", "ENOMEM: filesystem operation failed");
    return nullptr;
  }
  return promise;
}

napi_property_descriptor Method(const char* name, napi_callback callback) {
  return {name, nullptr, callback, nullptr, nullptr, nullptr, napi_enumerable, nullptr};
}

}  // namespace

NAPI_MODULE_INIT() {
  napi_value version;
  if (napi_create_int32(env, kInterfaceVersion, &version) != napi_ok) return nullptr;
  const napi_property_descriptor properties[] = {
      {"interfaceVersion", nullptr, nullptr, nullptr, nullptr, version, napi_enumerable, nullptr},
      Method("openRoot", Start<Operation::kOpenRoot>),
      Method("openAt", Start<Operation::kOpenAt>),
      Method("listAt", Start<Operation::kListAt>)};
  if (napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]),
                             properties) != napi_ok)
    return nullptr;
  return exports;
}
