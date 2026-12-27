package lab.worker;

import org.objectweb.asm.Type;
import org.objectweb.asm.tree.*;

import java.util.*;

import static lab.worker.JvmCompiler.shortText;
import static org.objectweb.asm.Opcodes.*;

/**
 * A deliberately small, bounded JVMS teaching model over javac's actual instruction stream.
 * No reflection, method handles, class loading, bootstrap calls, or real I/O on behalf of a student.
 */
final class JvmInterpreter {
    static final int MAX_STEPS = 240;
    static final int MAX_DEPTH = 16;
    private static final int MAX_SLOTS = 32;

    record State(String method, int pc, int nextPc, Object[] locals, List<Object> stack, List<String> calls) {}

    private static final class Stop extends RuntimeException {
        Stop(String reason) { super(reason); }
    }

    private static final class Frame {
        final JvmProgram.Method code;
        final ArrayList<Object> stack = new ArrayList<>();
        final Object[] locals;
        int index;

        Frame(JvmProgram.Method code) {
            if (code == null || code.instructions.isEmpty()) throw new Stop("目标方法没有可演示的指令");
            if (code.node.maxLocals > MAX_SLOTS || code.node.maxStack > MAX_SLOTS)
                throw new Stop("演示限制为每帧 32 个局部变量槽和 32 个操作数槽");
            this.code = code;
            this.locals = new Object[code.node.maxLocals];
        }

        int nextPc() {
            return index >= code.instructions.size() ? -1 : code.view.ops().get(index).pc();
        }
        void push(Object value) { stack.add(value); }
        Object pop() { return stack.removeLast(); }
        int popInt() { return (int) pop(); }
        void jump(LabelNode destination) { index = code.targets.get(destination); }
    }

    private final Trace trace;
    private final JvmProgram program;
    private final Deque<Frame> frames = new ArrayDeque<>();
    private int steps;
    private Object result;
    private String lastPrint;

    JvmInterpreter(Trace trace, JvmProgram program) {
        this.trace = trace;
        this.program = program;
    }

    void run() {
        if (program.entry == null) {
            stop("请添加 static int run() 或 static void main(String[] args) 作为教学入口", 0);
            return;
        }
        int line = 0;
        try {
            var entry = new Frame(program.entry);
            frames.push(entry);
            int params = Type.getArgumentCount(entry.code.node.desc);
            if (entry.code.isMain()) entry.locals[0] = "String[0]";
            else for (int i = 0; i < params; i++) entry.locals[i] = i + 1;
            String description = "从 " + entry.code.view.name() + " 开始推演，跳过类初始化和真实外部调用";
            if (params > 0) description += "，示例实参 " + Arrays.toString(Arrays.copyOf(entry.locals, params));
            snapshot("model-start", description, entry, -1, entry.code.view.ops().getFirst().line());

            while (!frames.isEmpty() && steps < MAX_STEPS) {
                var f = frames.getFirst();
                var op = f.code.view.ops().get(f.index);
                var instruction = f.code.instructions.get(f.index++);
                line = op.line();
                String detail = perform(f, instruction);
                steps++;
                Frame active = frames.isEmpty() ? f : frames.getFirst();
                int highlight = f == active ? op.pc() : -1;
                snapshot(frames.isEmpty() ? "model-complete" : "model-step",
                        f.code.view.name() + " @" + op.pc() + " · " + op.text() + "  " + detail,
                        active, highlight, line);
            }
            if (!frames.isEmpty()) throw new Stop("已推演 " + MAX_STEPS + " 步，达到步数上限");
        } catch (Stop reason) {
            stop(reason.getMessage(), line);
        }
    }

    private void stop(String reason, int line) {
        trace.event("model-stop", "教学模型", reason + "。可继续查看 javap 结果", line,
                Map.of("steps", steps), Trace.states(Thread.currentThread()), Map.of("type", "bytecode", "note", reason));
    }

    private void snapshot(String kind, String text, Frame active, int pc, int line) {
        var state = new State(active.code.view.key(), pc, active.nextPc(), active.locals.clone(),
                List.copyOf(active.stack), frames.stream().map(f -> f.code.view.key()).toList());
        var vars = new LinkedHashMap<String, Object>();
        vars.put("method", active.code.view.name());
        vars.put("steps", steps);
        vars.put("nextBci", active.nextPc());
        vars.put("depth", frames.size());
        vars.put("stackSize", active.stack.size());
        if (result != null) vars.put("result", result);
        if (lastPrint != null) vars.put("模拟打印", lastPrint);
        trace.event(kind, "教学模型", text, line, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "bytecode", "state", state));
    }

    private String perform(Frame f, AbstractInsnNode instruction) {
        int op = instruction.getOpcode();
        return switch (op) {
            case NOP -> "空操作";
            case ICONST_M1, ICONST_0, ICONST_1, ICONST_2, ICONST_3, ICONST_4, ICONST_5,
                    BIPUSH, SIPUSH, LDC, ACONST_NULL -> {
                Object value = switch (instruction) {
                    case IntInsnNode n -> n.operand;
                    case LdcInsnNode n when n.cst instanceof Integer -> n.cst;
                    case LdcInsnNode n when n.cst instanceof String s -> shortText(s, 40);
                    case LdcInsnNode ignored -> throw new Stop("仅推演 int 或 String 常量");
                    default -> op == ACONST_NULL ? "null" : op - ICONST_0;
                };
                f.push(value);
                yield "压入 " + value;
            }
            case ILOAD, ALOAD -> {
                int slot = ((VarInsnNode) instruction).var;
                f.push(f.locals[slot]);
                yield "读槽 " + slot + "，压入 " + f.locals[slot];
            }
            case ISTORE, ASTORE -> {
                int slot = ((VarInsnNode) instruction).var;
                f.locals[slot] = f.pop();
                yield "出栈写入槽 " + slot + " = " + f.locals[slot];
            }
            case IINC -> {
                IincInsnNode n = (IincInsnNode) instruction;
                f.locals[n.var] = (int) f.locals[n.var] + n.incr;
                yield "槽 " + n.var + " 更新为 " + f.locals[n.var] + "，操作数栈不变";
            }
            case INEG, I2B, I2S, I2C -> {
                int value = f.popInt();
                int out = switch (op) {
                    case INEG -> -value;
                    case I2B -> (byte) value;
                    case I2C -> (char) value;
                    default -> (short) value;
                };
                f.push(out);
                yield "将 " + value + " 转为 " + out;
            }
            case IADD, ISUB, IMUL, IDIV, IREM, ISHL, ISHR, IUSHR, IAND, IOR, IXOR -> {
                int right = f.popInt(), left = f.popInt();
                if ((op == IDIV || op == IREM) && right == 0)
                    throw new Stop("整数除数为 0，真实执行将抛出 ArithmeticException，模型不处理异常表");
                int value = switch (op) {
                    case IADD -> left + right;
                    case ISUB -> left - right;
                    case IMUL -> left * right;
                    case IDIV -> left / right;
                    case IREM -> left % right;
                    case ISHL -> left << right;
                    case ISHR -> left >> right;
                    case IUSHR -> left >>> right;
                    case IAND -> left & right;
                    case IOR -> left | right;
                    default -> left ^ right;
                };
                f.push(value);
                yield "先弹出 " + right + " 再弹出 " + left + "，结果 " + value + " 入栈";
            }
            case POP -> "丢弃栈顶 " + f.pop();
            case DUP -> {
                f.push(f.stack.getLast());
                yield "复制栈顶值";
            }
            case GOTO -> {
                f.jump(((JumpInsnNode) instruction).label);
                yield "跳至 @" + f.nextPc();
            }
            case IFEQ, IFNE, IFLT, IFGE, IFGT, IFLE, IF_ICMPEQ, IF_ICMPNE, IF_ICMPLT,
                    IF_ICMPGE, IF_ICMPGT, IF_ICMPLE -> {
                int right = op >= IF_ICMPEQ ? f.popInt() : 0, left = f.popInt();
                boolean take = switch (op) {
                    case IFEQ, IF_ICMPEQ -> left == right;
                    case IFNE, IF_ICMPNE -> left != right;
                    case IFLT, IF_ICMPLT -> left < right;
                    case IFGE, IF_ICMPGE -> left >= right;
                    case IFGT, IF_ICMPGT -> left > right;
                    default -> left <= right;
                };
                if (take) f.jump(((JumpInsnNode) instruction).label);
                yield (take ? "条件成立，跳至 @" : "条件不成立，继续 @") + f.nextPc();
            }
            case TABLESWITCH -> {
                var table = (TableSwitchInsnNode) instruction;
                int key = f.popInt();
                f.jump(key >= table.min && key <= table.max ? table.labels.get(key - table.min) : table.dflt);
                yield "查找连续键 " + key + "，跳至 @" + f.nextPc();
            }
            case LOOKUPSWITCH -> {
                var table = (LookupSwitchInsnNode) instruction;
                int key = f.popInt(), pos = table.keys.indexOf(key);
                f.jump(pos < 0 ? table.dflt : table.labels.get(pos));
                yield "匹配键 " + key + "，跳至 @" + f.nextPc();
            }
            case GETSTATIC -> {
                var field = (FieldInsnNode) instruction;
                if (!field.owner.equals("java/lang/System") || !field.name.equals("out"))
                    throw new Stop("模型不读取真实的静态字段");
                f.push("System.out");
                yield "压入符号 System.out";
            }
            case INVOKEVIRTUAL -> {
                var call = (MethodInsnNode) instruction;
                if (!call.owner.equals("java/io/PrintStream") || !call.name.equals("println")
                        || !Set.of("(I)V", "(Ljava/lang/String;)V", "()V").contains(call.desc))
                    throw new Stop("模型不调用实例方法，仅可示意 println(int/String)");
                lastPrint = call.desc.equals("()V") ? "" : String.valueOf(f.pop());
                if (!"System.out".equals(f.pop())) throw new Stop("仅支持 System.out.println");
                yield "模拟打印 “" + lastPrint + "”";
            }
            case INVOKESTATIC -> {
                var call = (MethodInsnNode) instruction;
                if (!call.owner.equals(program.internalName) || !JvmProgram.Method.takesIntegers(call.desc))
                    throw new Stop("仅推演同一个类中参数为 int 的静态方法");
                if (frames.size() >= MAX_DEPTH) throw new Stop("达到 " + MAX_DEPTH + " 层演示上限");
                var next = new Frame(program.methods.get(call.name + call.desc));
                for (int i = Type.getArgumentCount(call.desc) - 1; i >= 0; i--) next.locals[i] = f.popInt();
                frames.push(next);
                yield "实参转入新栈帧的局部变量表";
            }
            case IRETURN, ARETURN, RETURN -> {
                Object value = op == RETURN ? null : f.pop();
                frames.pop();
                if (frames.isEmpty()) result = value == null ? "void" : value;
                else if (value != null) frames.getFirst().push(value);
                yield (value == null ? "弹出当前帧" : "弹出当前帧，返回 " + value) +
                        (frames.isEmpty() ? "，推演结束" : " 至调用者");
            }
            default -> throw new Stop("模型暂不支持指令 " + f.code.view.ops().get(f.index - 1).text());
        };
    }
}
