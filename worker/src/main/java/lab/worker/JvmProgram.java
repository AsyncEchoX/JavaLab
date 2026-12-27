package lab.worker;

import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;

import java.util.*;

import static lab.worker.JvmCompiler.shortText;
import static org.objectweb.asm.Opcodes.*;

/** Read code and debug attributes without defining or linking any student type. */
final class JvmProgram {
    record Op(int pc, int line, String text) {}
    record Local(int slot, String name, String descriptor, int start, int end) {}
    record MethodView(String key, String name, String descriptor, int maxLocals, int maxStack,
                      List<Op> ops, List<Local> table) {}
    record ProgramView(String className, String entry, List<MethodView> methods) {}

    private static final int MAX_METHODS = 24;
    private static final int MAX_INSTRUCTIONS = 360;
    private static final int MAX_SCOPES = 128;

    // Mnemonics indexed by the opcode number in JVMS 21 §6.5.
    private static final String[] MNEMONICS = ("""
        nop aconst_null iconst_m1 iconst_0 iconst_1 iconst_2 iconst_3 iconst_4 iconst_5
        lconst_0 lconst_1 fconst_0 fconst_1 fconst_2 dconst_0 dconst_1 bipush sipush ldc ldc_w ldc2_w
        iload lload fload dload aload iload_0 iload_1 iload_2 iload_3 lload_0 lload_1 lload_2 lload_3
        fload_0 fload_1 fload_2 fload_3 dload_0 dload_1 dload_2 dload_3 aload_0 aload_1 aload_2 aload_3
        iaload laload faload daload aaload baload caload saload istore lstore fstore dstore astore
        istore_0 istore_1 istore_2 istore_3 lstore_0 lstore_1 lstore_2 lstore_3 fstore_0 fstore_1 fstore_2 fstore_3
        dstore_0 dstore_1 dstore_2 dstore_3 astore_0 astore_1 astore_2 astore_3
        iastore lastore fastore dastore aastore bastore castore sastore pop pop2 dup dup_x1 dup_x2 dup2 dup2_x1 dup2_x2 swap
        iadd ladd fadd dadd isub lsub fsub dsub imul lmul fmul dmul idiv ldiv fdiv ddiv irem lrem frem drem
        ineg lneg fneg dneg ishl lshl ishr lshr iushr lushr iand land ior lor ixor lxor iinc
        i2l i2f i2d l2i l2f l2d f2i f2l f2d d2i d2l d2f i2b i2c i2s lcmp fcmpl fcmpg dcmpl dcmpg
        ifeq ifne iflt ifge ifgt ifle if_icmpeq if_icmpne if_icmplt if_icmpge if_icmpgt if_icmple if_acmpeq if_acmpne
        goto jsr ret tableswitch lookupswitch ireturn lreturn freturn dreturn areturn return
        getstatic putstatic getfield putfield invokevirtual invokespecial invokestatic invokeinterface invokedynamic
        new newarray anewarray arraylength athrow checkcast instanceof monitorenter monitorexit wide multianewarray
        ifnull ifnonnull goto_w jsr_w
        """).trim().split("\\s+");

    private static final class Reader extends ClassReader {
        final Deque<Integer> offsets = new ArrayDeque<>();
        final Map<Label, Integer> labels = new IdentityHashMap<>();

        Reader(byte[] bytes) { super(bytes); }

        @Override protected void readBytecodeInstructionOffset(int pc) { offsets.add(pc); }

        @Override protected Label readLabel(int pc, Label[] array) {
            Label label = super.readLabel(pc, array);
            labels.put(label, pc);
            return label;
        }
    }

    static final class Method {
        final MethodNode node;
        final MethodView view;
        final List<AbstractInsnNode> instructions = new ArrayList<>();
        final Map<LabelNode, Integer> targets = new IdentityHashMap<>();

        Method(String key, MethodNode node, Deque<Integer> offsets, Map<LabelNode, Integer> labels) {
            this.node = node;
            List<Op> ops = new ArrayList<>();
            int line = 0;
            for (var insn : node.instructions) {
                if (insn instanceof LineNumberNode position) line = position.line;
                if (insn instanceof LabelNode label) targets.put(label, instructions.size());
                if (insn.getOpcode() < 0) continue;
                instructions.add(insn);
                ops.add(new Op(offsets.remove(), line, shortText(describe(insn, labels), 60)));
            }
            List<Local> table = new ArrayList<>();
            if (node.localVariables != null) for (var local : node.localVariables) {
                table.add(new Local(local.index, shortText(local.name, 36), shortText(local.desc, 48),
                        labels.get(local.start), labels.get(local.end)));
            }
            view = new MethodView(key, shortText(node.name, 40), shortText(node.desc, 72),
                    node.maxLocals, node.maxStack, ops, table);
        }

        private static String describe(AbstractInsnNode instruction, Map<LabelNode, Integer> labels) {
            String op = MNEMONICS[instruction.getOpcode()];
            return switch (instruction) {
                case VarInsnNode v -> op + (v.var < 4 && v.getOpcode() != RET ? "_" : " ") + v.var;
                case IntInsnNode i -> op + " " + i.operand;
                case LdcInsnNode c -> op + " " + c.cst;
                case IincInsnNode i -> op + " " + i.var + ", " + i.incr;
                case JumpInsnNode j -> op + " " + labels.get(j.label);
                case FieldInsnNode f -> op + " " + f.owner + "." + f.name;
                case MethodInsnNode m -> op + " " + m.owner + "." + m.name + m.desc;
                case InvokeDynamicInsnNode d -> op + " " + d.name + d.desc;
                case TypeInsnNode t -> op + " " + t.desc;
                case MultiANewArrayInsnNode a -> op + " " + a.desc + " × " + a.dims;
                default -> op;
            };
        }

        int priority() {
            if ((node.access & ACC_STATIC) == 0 || node.name.startsWith("<") || instructions.isEmpty()
                    || (node.access & ACC_SYNTHETIC) != 0) return 99;
            if (node.name.equals("run") && node.desc.startsWith("()")) return 0;
            if (isMain()) return 1;
            if (node.desc.startsWith("()")) return 2;
            if (takesIntegers(node.desc)) return 3;
            return 99;
        }

        boolean isMain() { return node.name.equals("main") && node.desc.equals("([Ljava/lang/String;)V"); }
        static boolean takesIntegers(String descriptor) {
            return Arrays.stream(Type.getArgumentTypes(descriptor)).allMatch(t -> t.getSort() == Type.INT);
        }
    }

    final String internalName;
    final Map<String, Method> methods = new LinkedHashMap<>();
    final Method entry;
    final ProgramView view;

    JvmProgram(byte[] bytes) {
        var reader = new Reader(bytes);
        var clazz = new ClassNode();
        reader.accept(clazz, ClassReader.SKIP_FRAMES);
        internalName = clazz.name;
        int count = clazz.methods.stream().mapToInt(m -> m.localVariables == null ? 0 : m.localVariables.size()).sum();
        if (reader.offsets.size() > MAX_INSTRUCTIONS || clazz.methods.size() > MAX_METHODS || count > MAX_SCOPES)
            throw new IllegalArgumentException("类太大，已保留 javap 文本。请精简至 24 个方法、360 条指令及 128 项局部变量以内");
        var labels = new IdentityHashMap<LabelNode, Integer>();
        reader.labels.forEach((label, pc) -> {
            if (label.info instanceof LabelNode node) labels.put(node, pc);
        });
        for (var method : clazz.methods) {
            var value = new Method("m" + methods.size(), method, reader.offsets, labels);
            methods.put(method.name + method.desc, value);
        }
        entry = methods.values().stream().filter(m -> m.priority() < 99)
                .min(Comparator.comparingInt(Method::priority)).orElse(null);
        view = new ProgramView(shortText(internalName.replace('/', '.'), 80),
                entry == null ? "" : entry.view.key(), methods.values().stream().map(m -> m.view).toList());
    }
}
